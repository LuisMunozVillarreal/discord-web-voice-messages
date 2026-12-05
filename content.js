/**
 * Hermes — Discord Web Voice Messages
 * Content script (isolated world).
 *
 * Responsibilities:
 *  1. Render a mic button in Discord's right-hand composer controls.
 *  2. Relay clicks/state between the isolated world UI and the page world via
 *     window.postMessage (the only cross-world channel).
 *
 * The heavy lifting (webpack module hook, recording, waveform, send) is in
 * inject.js — it must run in the page world.
 */
(() => {
  "use strict";

  const CHANNEL = "hermes-vmsg";
  const BTN_ID = "hermes-vmsg-btn";
  const DISCARD_BTN_ID = "hermes-vmsg-discard-btn";
  const TOAST_ID = "hermes-vmsg-toast";
  const FEEDBACK_ID = "hermes-vmsg-feedback";
  const BOOTSTRAP = globalThis.__hermesVmsgBootstrap;

  // ---------------------------------------------------------------------------
  // 1. Mic button UI.
  // ---------------------------------------------------------------------------
  const ICONS = {
    mic: '<svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="9" y="2" width="6" height="12" rx="3"/><polyline points="5,10 5,13 8,17 16,17 19,13 19,10" fill="none" stroke="currentColor" stroke-width="2"/><rect x="11" y="17" width="2" height="4"/><rect x="7" y="21" width="10" height="2"/></svg>',
    send: '<svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><polygon points="5,3 21,12 5,21 8,13 14,12 8,11"/></svg>',
    trash: '<svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="5" y="6" width="14" height="2"/><rect x="9" y="3" width="6" height="2"/><polygon points="7,10 17,10 16,21 8,21"/></svg>',
  };

  function buildButton() {
    const btn = document.createElement("button");
    btn.id = BTN_ID;
    btn.type = "button";
    btn.className = "hermes-vmsg-btn";
    btn.setAttribute("aria-label", "Record voice message (Hermes)");
    btn.title = "Record voice message (Hermes)";
    btn.innerHTML = ICONS.mic;
    btn.addEventListener("click", () => {
      signalRuntime();
      window.postMessage({ source: CHANNEL, cmd: state.recording ? "send" : "start" }, "*");
    });
    return btn;
  }

  function buildDiscardButton() {
    const btn = document.createElement("button");
    btn.id = DISCARD_BTN_ID;
    btn.type = "button";
    btn.className = "hermes-vmsg-btn hermes-vmsg-discard-btn";
    btn.setAttribute("aria-label", "Delete recording (Hermes)");
    btn.title = "Delete recording (Hermes)";
    btn.innerHTML = ICONS.trash;
    btn.hidden = true;
    btn.addEventListener("click", () => {
      window.postMessage({ source: CHANNEL, cmd: "discard" }, "*");
    });
    return btn;
  }

  function buildRecordingFeedback() {
    const feedback = document.createElement("div");
    feedback.id = FEEDBACK_ID;
    feedback.setAttribute("role", "status");
    feedback.setAttribute("aria-live", "polite");
    feedback.innerHTML = `
      <span class="hermes-vmsg-live-dot" aria-hidden="true"></span>
      <span class="hermes-vmsg-timer">0:00</span>
      <span class="hermes-vmsg-level" aria-label="Microphone input level">
        <span class="hermes-vmsg-level-fill"></span>
      </span>`;
    document.body.appendChild(feedback);
    return feedback;
  }

  function formatElapsed(elapsedMs) {
    const totalSeconds = Math.max(0, Math.floor((elapsedMs || 0) / 1000));
    const minutes = Math.floor(totalSeconds / 60);
    return minutes + ":" + String(totalSeconds % 60).padStart(2, "0");
  }

  function positionRecordingFeedback() {
    const feedback = document.getElementById(FEEDBACK_ID);
    if (!feedback || !button || !button.isConnected) return;
    const rect = button.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const width = 154;
    feedback.style.left = Math.max(8, Math.min(window.innerWidth - width - 8, rect.right - width)) + "px";
    feedback.style.top = Math.max(8, rect.top - 38) + "px";
  }

  function updateRecordingFeedback(elapsedMs, level) {
    let feedback = document.getElementById(FEEDBACK_ID);
    if (!feedback) feedback = buildRecordingFeedback();
    const normalizedLevel = Math.max(0, Math.min(1, Number(level) || 0));
    feedback.querySelector(".hermes-vmsg-timer").textContent = formatElapsed(elapsedMs);
    feedback.querySelector(".hermes-vmsg-level-fill").style.width = Math.max(3, normalizedLevel * 100) + "%";
    feedback.classList.toggle("receiving", normalizedLevel >= 0.035);
    feedback.classList.add("visible");
    positionRecordingFeedback();
  }

  function hideRecordingFeedback() {
    const feedback = document.getElementById(FEEDBACK_ID);
    if (feedback) feedback.classList.remove("visible", "receiving");
  }

  let button = null;
  let discardButton = null;
  let floatingAnchor = null;
  let placementFrame = null;

  const TEXTBOX_SELECTOR = '[role="textbox"][contenteditable="true"]';

  function findRightComposerControl(textbox) {
    const root = textbox.closest("form") || textbox.closest('[class*="channelTextArea"]');
    if (!root) return null;
    const textRect = textbox.getBoundingClientRect();
    const minRightControlX = textRect.left + textRect.width * 0.65;
    return Array.from(root.querySelectorAll('button, [role="button"]'))
      .filter((candidate) => {
        if (candidate.id === BTN_ID || candidate.id === DISCARD_BTN_ID || candidate.closest("#" + BTN_ID) || candidate.closest("#" + DISCARD_BTN_ID)) return false;
        const label = candidate.getAttribute("aria-label") || "";
        if (/attach|upload|more message options/i.test(label)) return false;
        const rect = candidate.getBoundingClientRect();
        const verticallyAligned = rect.bottom > textRect.top && rect.top < textRect.bottom;
        return rect.width > 0 && rect.height > 0 && verticallyAligned && rect.left >= minRightControlX;
      })
      .sort((a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left)[0] || null;
  }

  function positionFloatingButton() {
    if (!button || !button.isConnected || !button.classList.contains("floating")) return;
    if (!floatingAnchor || !floatingAnchor.isConnected) {
      floatingAnchor = document.querySelector(TEXTBOX_SELECTOR);
    }
    if (!floatingAnchor) return;
    const rect = floatingAnchor.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    // If Discord exposes no usable right-hand toolbar, place the control just
    // above the composer's right edge. It remains visible without covering the
    // attach (+) button, editable text, or native right-side controls.
    const left = Math.max(8, Math.min(window.innerWidth - 44, rect.right - 36));
    const top = Math.max(8, rect.top - 44);
    button.style.left = left + "px";
    button.style.top = top + "px";
  }

  function scheduleFloatingPosition() {
    if (placementFrame) return;
    placementFrame = requestAnimationFrame(() => {
      placementFrame = null;
      positionFloatingButton();
      positionRecordingFeedback();
    });
  }

  function attachButton() {
    const existing = document.getElementById(BTN_ID);
    if (existing) button = existing;
    const existingDiscard = document.getElementById(DISCARD_BTN_ID);
    if (existingDiscard) discardButton = existingDiscard;

    const textbox = document.querySelector(TEXTBOX_SELECTOR);
    if (!textbox) return false;
    if (!button) button = buildButton();
    if (!discardButton) discardButton = buildDiscardButton();

    // Preferred path: join the right-side composer toolbar (gift/GIF/sticker/
    // emoji region). Never insert into the fixed-width attach (+) wrapper.
    const rightControl = findRightComposerControl(textbox);
    if (rightControl && rightControl.parentElement) {
      button.classList.remove("floating");
      button.dataset.placement = "right-toolbar";
      button.style.left = "";
      button.style.top = "";
      if (button.parentElement !== rightControl.parentElement || button.nextSibling !== rightControl) {
        rightControl.parentElement.insertBefore(button, rightControl);
      }
      if (discardButton.parentElement !== rightControl.parentElement || discardButton.nextSibling !== button) {
        rightControl.parentElement.insertBefore(discardButton, button);
      }
      discardButton.hidden = !state.recording;
      floatingAnchor = null;
      return true;
    }

    // Do not float outside the composer if Discord changes its control DOM.
    // Hiding is safer than overlapping Attach or escaping the text bar.
    if (button.isConnected) button.remove();
    if (discardButton.isConnected) discardButton.remove();
    button = null;
    discardButton = null;
    floatingAnchor = null;
    return false;
  }

  // Discord frequently remounts the composer on channel switches. Keep the
  // observer alive and debounce placement to one animation frame.
  function watchForChatBar() {
    const observer = new MutationObserver(() => {
      if (document.readyState === "complete" || document.readyState === "interactive") {
        scheduleFloatingPosition();
        attachButton();
      }
    });
    observer.observe(document.documentElement, { childList: true, subtree: true });
    window.addEventListener("resize", scheduleFloatingPosition, { passive: true });
    window.addEventListener("scroll", scheduleFloatingPosition, { passive: true, capture: true });
  }

  // ---------------------------------------------------------------------------
  // 3. Toast (self-drawn; no Discord internal modules needed for this).
  // ---------------------------------------------------------------------------
  let toastTimer = null;

  function showToast(message, kind) {
    let toast = document.getElementById(TOAST_ID);
    if (!toast) {
      toast = document.createElement("div");
      toast.id = TOAST_ID;
      toast.className = "hermes-vmsg-toast";
      document.body.appendChild(toast);
    }
    toast.textContent = message;
    toast.dataset.kind = kind || "info";
    toast.classList.add("visible");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove("visible"), 4000);
  }

  // ---------------------------------------------------------------------------
  // 4. Cross-world event bridge: page world -> UI.
  // ---------------------------------------------------------------------------
  const state = {
    ready: false,
    recording: false,
    sending: false,
  };

  function setRecording(on, elapsedMs, level) {
    state.recording = on;
    if (button) {
      button.innerHTML = on ? ICONS.send : ICONS.mic;
      button.classList.toggle("recording", on);
      button.setAttribute("aria-label", on ? "Send recording (Hermes)" : "Record voice message (Hermes)");
      button.title = on ? "Send recording (Hermes)" : "Record voice message (Hermes)";
    }
    if (discardButton) discardButton.hidden = !on;
    if (on) updateRecordingFeedback(elapsedMs || 0, level || 0);
    else hideRecordingFeedback();
  }

  function setSending(on) {
    state.sending = on;
    if (!button) return;
    button.disabled = on;
    button.classList.toggle("sending", on);
  }

  window.addEventListener("message", (event) => {
    const data = event.data;
    if (!data || data.source !== CHANNEL) return;
    if (data.cmd === "ui-refresh") {
      attachButton();
      scheduleFloatingPosition();
      return;
    }
    switch (data.type) {
      case "ready":
        state.ready = true;
        attachButton();
        break;
      case "not-ready":
        state.ready = false;
        break;
      case "recording":
        setRecording(true, data.elapsedMs, data.level);
        break;
      case "recording-progress":
        if (state.recording) updateRecordingFeedback(data.elapsedMs, data.level);
        break;
      case "stopped":
        setRecording(false);
        break;
      case "discarded":
        setRecording(false);
        showToast("Recording deleted", "info");
        break;
      case "sending":
        setSending(true);
        break;
      case "sent":
        setSending(false);
        setRecording(false);
        showToast("Voice message sent", "ok");
        break;
      case "error":
        setSending(false);
        setRecording(false);
        showToast(data.message || "Voice message failed", "error");
        break;
    }
  });

  // Ask the page world for its state once the button exists.
  function pingPageWorld() {
    window.postMessage({ source: CHANNEL, cmd: "status" }, "*");
  }

  function signalRuntime() {
    BOOTSTRAP.notifyAssetsLoaded(window, chrome.runtime.getURL(""));
    pingPageWorld();
  }

  // ---------------------------------------------------------------------------
  // Boot.
  // ---------------------------------------------------------------------------
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => {
      attachButton();
      watchForChatBar();
      signalRuntime();
    }, { once: true });
  } else {
    attachButton();
    watchForChatBar();
    signalRuntime();
  }

  // Keep the button alive and correctly positioned across channel switches.
  setInterval(() => {
    attachButton();
    scheduleFloatingPosition();
    if (!state.ready) signalRuntime();
  }, 2000);

  // Shared styles for the button + toast.
  const style = document.createElement("style");
  style.textContent = `
    #hermes-vmsg-btn, #hermes-vmsg-discard-btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 36px;
      height: 36px;
      padding: 0;
      border: none;
      border-radius: 50%;
      background: transparent;
      color: #b5bac1;
      cursor: pointer;
      transition: background 0.15s ease, color 0.15s ease;
    }
    #hermes-vmsg-btn:hover, #hermes-vmsg-discard-btn:hover { background: rgba(255,255,255,0.06); color: #dbdee1; }

    #hermes-vmsg-discard-btn { color: #b5bac1; }
    #hermes-vmsg-discard-btn:hover { color: #f23f43; }
    #hermes-vmsg-discard-btn[hidden] { display: none; }
    #hermes-vmsg-btn.floating {
      position: fixed;
      z-index: 99999;
      background: #2b2d31;
      box-shadow: 0 2px 8px rgba(0,0,0,0.35);
    }
    #hermes-vmsg-btn.floating:hover { background: #383a40; }
    #hermes-vmsg-btn.recording { color: #f23f43; animation: hermes-vmsg-pulse 1.2s ease-in-out infinite; }
    #hermes-vmsg-btn.sending { opacity: 0.5; cursor: wait; }
    @keyframes hermes-vmsg-pulse {
      0%, 100% { opacity: 1; }
      50% { opacity: 0.45; }
    }
    #hermes-vmsg-feedback {
      position: fixed;
      z-index: 99999;
      box-sizing: border-box;
      display: flex;
      align-items: center;
      gap: 8px;
      width: 154px;
      height: 30px;
      padding: 5px 9px;
      border-radius: 7px;
      color: #dbdee1;
      background: #1e1f22;
      box-shadow: 0 3px 12px rgba(0,0,0,0.4);
      font: 600 12px/1 system-ui, sans-serif;
      font-variant-numeric: tabular-nums;
      opacity: 0;
      pointer-events: none;
      transform: translateY(4px);
      transition: opacity 0.12s ease, transform 0.12s ease;
    }
    #hermes-vmsg-feedback.visible { opacity: 1; transform: translateY(0); }
    .hermes-vmsg-live-dot {
      flex: 0 0 8px;
      width: 8px;
      height: 8px;
      border-radius: 50%;
      background: #80848e;
      transition: background 0.08s ease, box-shadow 0.08s ease;
    }
    #hermes-vmsg-feedback.receiving .hermes-vmsg-live-dot {
      background: #f23f43;
      box-shadow: 0 0 0 3px rgba(242,63,67,0.18);
    }
    .hermes-vmsg-timer { flex: 0 0 32px; }
    .hermes-vmsg-level {
      flex: 1;
      height: 6px;
      overflow: hidden;
      border-radius: 999px;
      background: #4e5058;
    }
    .hermes-vmsg-level-fill {
      display: block;
      width: 3%;
      height: 100%;
      border-radius: inherit;
      background: #80848e;
      transition: width 0.08s linear, background 0.08s ease;
    }
    #hermes-vmsg-feedback.receiving .hermes-vmsg-level-fill { background: #f23f43; }
    #hermes-vmsg-toast {
      position: fixed;
      left: 50%;
      bottom: 32px;
      transform: translate(-50%, 16px);
      z-index: 99999;
      padding: 10px 16px;
      border-radius: 8px;
      font-size: 14px;
      font-weight: 500;
      color: #fff;
      background: #1e1f22;
      box-shadow: 0 8px 24px rgba(0,0,0,0.4);
      opacity: 0;
      pointer-events: none;
      transition: opacity 0.2s ease, transform 0.2s ease;
    }
    #hermes-vmsg-toast.visible { opacity: 1; transform: translate(-50%, 0); }
    #hermes-vmsg-toast[data-kind="error"] { background: #da373c; }
    #hermes-vmsg-toast[data-kind="ok"] { background: #248046; }
    #hermes-vmsg-toast[data-kind="warn"] { background: #b5892a; }
  `;
  (document.head || document.documentElement).appendChild(style);
})();
