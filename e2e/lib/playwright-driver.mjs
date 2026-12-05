import { assertDedicatedThread } from "./discord-page.mjs";

const MIC_SELECTOR = "#hermes-vmsg-btn";
const DISCARD_SELECTOR = "#hermes-vmsg-discard-btn";
const FEEDBACK_SELECTOR = "#hermes-vmsg-feedback";
const TOAST_SELECTOR = "#hermes-vmsg-toast";

export function summarizePostedMessage(body) {
  const attachment = body?.attachments?.[0] || null;
  if (!body?.id || !attachment) return null;
  return {
    id: String(body.id),
    flags: Number(body.flags) || 0,
    hasNativeVoiceMarker: Boolean((Number(body.flags) || 0) & (1 << 13)),
    audioUrl: attachment.url || null,
    contentType: attachment.content_type || null,
    filename: attachment.filename || null,
  };
}

export class PlaywrightDiscordDriver {
  constructor({ page, recorder, threadUrl }) {
    this.threadUrl = threadUrl;
    this.page = page;
    this.recorder = recorder;
    this.messagePostCount = 0;
    this.lastPostedMessage = null;
  }

  bindDiagnostics() {
    if (!this.recorder) return;
    this.page.on("console", (message) => {
      const text = message.text();
      if (message.type() === "error" || text.includes("[hermes-vmsg]")) {
        void this.recorder.event("console", { level: message.type(), text });
      }
    });
    this.page.on("pageerror", (error) => {
      void this.recorder.event("pageerror", { message: error.message, stack: error.stack });
    });
    this.page.on("response", async (response) => {
      const url = response.url();
      if (!url.includes("discord.com/api/")) return;
      const pathname = new URL(url).pathname;
      const method = response.request().method();
      const isMessagePost = method === "POST" && /\/channels\/[^/]+\/messages$/.test(pathname);
      if (isMessagePost) {
        this.messagePostCount += 1;
      }
      let postedMessage = null;
      if (isMessagePost && response.status() < 400) {
        try {
          postedMessage = summarizePostedMessage(await response.json());
          this.lastPostedMessage = postedMessage;
        } catch {
          // A successful response without readable JSON is still logged below.
        }
      }
      if (response.status() >= 400 || isMessagePost) {
        let discordError = null;
        if (response.status() >= 400) {
          try {
            const body = await response.json();
            const summarize = (value, depth = 0) => {
              if (!value || typeof value !== "object" || depth > 5) return null;
              const result = {};
              for (const [key, nested] of Object.entries(value)) {
                if (key === "code" || key === "message") result[key] = String(nested).slice(0, 300);
                else if (key === "_errors" && Array.isArray(nested)) {
                  result._errors = nested.slice(0, 8).map((item) => ({
                    code: item?.code ? String(item.code).slice(0, 100) : null,
                    message: item?.message ? String(item.message).slice(0, 300) : null,
                  }));
                } else if (nested && typeof nested === "object") {
                  const child = summarize(nested, depth + 1);
                  if (child && Object.keys(child).length) result[key] = child;
                }
              }
              return result;
            };
            discordError = summarize(body);
          } catch {
            // Non-JSON error response; status/path are still recorded.
          }
        }
        void this.recorder.event("api-response", {
          method,
          path: pathname,
          status: response.status(),
          discordError,
          postedMessage: postedMessage ? {
            id: postedMessage.id,
            filename: postedMessage.filename,
            contentType: postedMessage.contentType,
            hasNativeVoiceMarker: postedMessage.hasNativeVoiceMarker,
          } : null,
        });
      }
    });
    this.page.on("requestfailed", (request) => {
      if (request.url().includes("discord.com/api/")) {
        void this.recorder.event("requestfailed", {
          method: request.method(),
          url: new URL(request.url()).pathname,
          failure: request.failure()?.errorText,
        });
      }
    });
    this.page.on("framenavigated", (frame) => {
      if (frame === this.page.mainFrame()) {
        void this.recorder.event("navigation", { url: frame.url() });
      }
    });
  }

  async navigate(url) {
    assertDedicatedThread(url, this.threadUrl);
    const threadUrl = new URL(url);
    const parentUrl = `${threadUrl.origin}${threadUrl.pathname.split("/").slice(0, 3).join("/")}`;
    await this.page.goto(parentUrl, { waitUntil: "commit", timeout: 45_000 });
    await this.page
      .waitForFunction(
        () => document.querySelectorAll('[role="textbox"][contenteditable="true"]').length > 0,
        null,
        { timeout: 45_000 },
      )
      .catch(() => {});
    await this.page.goto(url, { waitUntil: "commit", timeout: 45_000 });
    await this.page.waitForFunction(
      () => document.querySelectorAll('[role="textbox"][contenteditable="true"]').length > 0,
      null,
      { timeout: 90_000 },
    ).catch(() => {
      throw new Error("Discord thread route committed but the composer did not hydrate");
    });
    await this.page.waitForTimeout(2_000);
  }

  currentUrl() {
    return this.page.url();
  }

  async isAuthenticated() {
    if (this.page.url().includes("/login")) return false;
    const textboxAppeared = await this.page
      .waitForFunction(
        () => {
          const textbox = document.querySelector('[role="textbox"][contenteditable="true"]');
          const onLoginScreen = /log in to discord/i.test(document.body?.innerText || "");
          return Boolean(textbox) || onLoginScreen;
        },
        { timeout: 45_000 },
      )
      .then(() => true)
      .catch(() => false);
    if (!textboxAppeared) return false;
    const textbox = await this.page.locator('[role="textbox"][contenteditable="true"]').count();
    const onLoginScreen = await this.page.evaluate(
      () => /log in to discord/i.test(document.body?.innerText || ""),
    );
    return textbox > 0 && !onLoginScreen;
  }

  extensionStatus() {
    return this.page.evaluate(() => window.__hermesVmsg?.status?.() || null);
  }

  async waitForExtension() {
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      await this.#logExtensionDiagnostics(attempt);
      const present = await this.page
        .waitForFunction(() => Boolean(window.__hermesVmsg), { timeout: 20_000 })
        .then(() => true)
        .catch(() => false);
      if (present) {
        const status = await this.extensionStatus();
        if (status?.ready) return status;
      }
      await this.page.reload({ waitUntil: "domcontentloaded", timeout: 45_000 });
      await this.page.waitForTimeout(2_500);
    }
    return null;
  }

  async #logExtensionDiagnostics(attempt) {
    if (!this.recorder) return;
    try {
      const targets = await this.page.context().newCDPSession(this.page).then((session) =>
        session.send("Target.getTargets").then(({ targetInfos }) =>
          targetInfos
            .filter((target) => /^chrome-extension:\/\//.test(target.url))
            .map((target) => ({ type: target.type, url: target.url })),
        ),
      );
      await this.recorder.event("extension-targets", { attempt, targets });
    } catch (error) {
      await this.recorder.event("extension-targets-error", {
        attempt,
        message: error.message,
      });
    }
    const pageState = await this.page.evaluate(() => ({
      chromeRuntime: typeof chrome?.runtime?.id === "string",
      injectScriptPresent: Boolean(
        document.querySelector('script[src*="inject.js"]'),
      ),
    })).catch((error) => ({ chromeRuntime: null, error: error.message }));
    await this.recorder.event("extension-page-state", { attempt, ...pageState });
  }

  messages() {
    return this.page.evaluate(() => {
      const nodes = Array.from(
        document.querySelectorAll('li[id^="chat-messages-"], [data-list-item-id^="chat-messages"]'),
      );
      return nodes.map((node, index) => ({
        id: node.id || node.getAttribute("data-list-item-id") || `message-${index}`,
        hasNativeVoiceMarker: Boolean(
          node.querySelector(
            'audio, [class*="voiceMessage"], [class*="waveform"], [aria-label*="Voice message" i], [aria-label*="Play voice" i]',
          ),
        ),
        audioUrl:
          node.querySelector("audio")?.currentSrc ||
          node.querySelector("audio")?.src ||
          Array.from(node.querySelectorAll("a"))
            .map((anchor) => anchor.href)
            .find((href) => /cdn\.discordapp\.com\/attachments\/.+voice-message/i.test(href)) ||
          null,
      }));
    });
  }

  async waitForMessagesAfter(baselineIds, timeout = 20_000) {
    await this.page.waitForFunction(
      ({ ids }) => {
        const baseline = new Set(ids);
        const nodes = Array.from(
          document.querySelectorAll('li[id^="chat-messages-"], [data-list-item-id^="chat-messages"]'),
        );
        return nodes.some((node, index) => {
          const id = node.id || node.getAttribute("data-list-item-id") || `message-${index}`;
          if (baseline.has(id)) return false;
          return Boolean(node.querySelector(
            'audio, [class*="voiceMessage"], [class*="waveform"], [aria-label*="Voice message" i], [aria-label*="Play voice" i]',
          ));
        });
      },
      { ids: baselineIds },
      { timeout },
    );
    return this.messages();
  }

  async assertOggAudio(message) {
    if (!message?.audioUrl) {
      throw new Error("new native voice message has no downloadable audio URL");
    }
    const url = new URL(message.audioUrl);
    if (url.protocol !== "https:" || url.hostname !== "cdn.discordapp.com") {
      throw new Error("new native voice message audio URL is not on Discord CDN");
    }
    const response = await this.page.request.get(message.audioUrl);
    if (!response.ok()) {
      throw new Error(`Discord voice attachment download failed with HTTP ${response.status()}`);
    }
    const body = await response.body();
    const magic = body.subarray(0, 4).toString("ascii");
    const result = { ok: magic === "OggS", magic };
    if (this.recorder) await this.recorder.event("voice-container", result);
    if (!result.ok) {
      throw new Error(`Discord voice attachment is not Ogg (magic ${JSON.stringify(magic)})`);
    }
    return result;
  }

  async waitForPostedMessage(timeout = 5_000) {
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) {
      if (this.lastPostedMessage) return this.lastPostedMessage;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error("Discord message POST succeeded but its response was not captured");
  }

  async screenshot(name) {
    if (!this.recorder) return;
    await this.page.screenshot({ path: this.recorder.artifactPath(name), fullPage: false });
  }

  async assertMicPlacement() {
    const result = await this.page.evaluate((micSelector) => {
      const mic = document.querySelector(micSelector);
      const textbox = document.querySelector('[role="textbox"][contenteditable="true"]');
      const composer = textbox?.closest('[class*="channelTextArea"]') || textbox?.closest("form");
      const attach = composer?.querySelector('[role="button"][aria-label*="More message options" i], button[aria-label*="attach" i]');
      if (!mic || !composer) return { ok: false, reason: "mic or composer missing" };
      const m = mic.getBoundingClientRect();
      const c = composer.getBoundingClientRect();
      const a = attach?.getBoundingClientRect();
      const inside = m.left >= c.left && m.right <= c.right && m.top >= c.top && m.bottom <= c.bottom;
      const overlapsAttach = Boolean(a && m.left < a.right && m.right > a.left && m.top < a.bottom && m.bottom > a.top);
      return {
        ok: inside && !overlapsAttach,
        inside,
        overlapsAttach,
        placement: mic.dataset.placement || null,
        mic: { left: Math.round(m.left), top: Math.round(m.top), right: Math.round(m.right), bottom: Math.round(m.bottom) },
        composer: { left: Math.round(c.left), top: Math.round(c.top), right: Math.round(c.right), bottom: Math.round(c.bottom) },
      };
    }, MIC_SELECTOR);
    if (this.recorder) await this.recorder.event("mic-placement", result);
    if (!result.ok) throw new Error(`unsafe microphone placement: ${JSON.stringify(result)}`);
    return result;
  }

  async startRecording() {
    assertDedicatedThread(this.page.url(), this.threadUrl);
    const mic = this.page.locator(MIC_SELECTOR);
    await mic.waitFor({ state: "visible", timeout: 20_000 });
    assertDedicatedThread(this.page.url(), this.threadUrl);
    await mic.click();
    try {
      await this.page.locator(`${FEEDBACK_SELECTOR}.visible`).waitFor({ state: "visible", timeout: 10_000 });
    } catch (error) {
      const diagnostics = await this.page.evaluate((toastSelector) => {
        const toast = document.querySelector(toastSelector);
        const status = window.__hermesVmsg?.status?.() || null;
        return {
          toast: toast?.textContent || null,
          status: status ? {
            version: status.version,
            ready: status.ready,
            captured: status.captured,
          } : null,
        };
      }, TOAST_SELECTOR).catch(() => null);
      const detail = diagnostics?.toast || JSON.stringify(diagnostics || { error: error.message });
      throw new Error(`recording did not start: ${detail}`);
    }
  }

  async assertRecordingControls() {
    const result = await this.page.evaluate(({ sendSelector, discardSelector }) => {
      const send = document.querySelector(sendSelector);
      const discard = document.querySelector(discardSelector);
      const textbox = document.querySelector('[role="textbox"][contenteditable="true"]');
      const composer = textbox?.closest('[class*="channelTextArea"]') || textbox?.closest("form");
      if (!send || !discard || !composer) return { ok: false, reason: "recording controls or composer missing" };
      const s = send.getBoundingClientRect();
      const d = discard.getBoundingClientRect();
      const c = composer.getBoundingClientRect();
      const inside = [s, d].every((rect) =>
        rect.width > 0 && rect.height > 0 && rect.left >= c.left && rect.right <= c.right && rect.top >= c.top && rect.bottom <= c.bottom,
      );
      const labels = {
        send: send.getAttribute("aria-label"),
        discard: discard.getAttribute("aria-label"),
      };
      return {
        ok: inside && labels.send === "Send recording (Hermes)" && labels.discard === "Delete recording (Hermes)",
        inside,
        labels,
        adjacent: discard.nextElementSibling === send,
      };
    }, { sendSelector: MIC_SELECTOR, discardSelector: DISCARD_SELECTOR });
    if (this.recorder) await this.recorder.event("recording-controls", result);
    if (!result.ok || !result.adjacent) throw new Error(`invalid recording controls: ${JSON.stringify(result)}`);
    return result;
  }

  async waitForAudioActivity() {
    // Chromium's fake capture can be attenuated by Discord/WebRTC processing, so
    // require proof that recording is progressing; report level/receiving as
    // separate evidence rather than blocking the send before it can be tested.
    await this.page.waitForFunction(
      (selector) => {
        const feedback = document.querySelector(selector);
        const timer = feedback?.querySelector(".hermes-vmsg-timer")?.textContent;
        return feedback?.classList.contains("visible") && timer && timer !== "0:00";
      },
      FEEDBACK_SELECTOR,
      { timeout: 10_000 },
    );
    await this.page.waitForTimeout(1_200);
    return this.page.evaluate((selector) => {
      const feedback = document.querySelector(selector);
      const width = feedback?.querySelector(".hermes-vmsg-level-fill")?.style.width || "0%";
      return {
        timer: feedback?.querySelector(".hermes-vmsg-timer")?.textContent || null,
        level: Number.parseFloat(width) / 100,
        receiving: Boolean(feedback?.classList.contains("receiving")),
      };
    }, FEEDBACK_SELECTOR);
  }

  async stopRecording() {
    assertDedicatedThread(this.page.url(), this.threadUrl);
    await this.page.locator(MIC_SELECTOR).click();
    await this.page.waitForFunction(
      (selector) => !document.querySelector(selector)?.classList.contains("visible"),
      FEEDBACK_SELECTOR,
      { timeout: 15_000 },
    );
  }

  async discardRecording() {
    const discard = this.page.locator(DISCARD_SELECTOR);
    await discard.waitFor({ state: "visible", timeout: 10_000 });
    assertDedicatedThread(this.page.url(), this.threadUrl);
    await discard.click();
    await this.page.waitForFunction(
      ({ feedbackSelector, discardSelector }) =>
        !document.querySelector(feedbackSelector)?.classList.contains("visible") &&
        document.querySelector(discardSelector)?.hidden === true,
      { feedbackSelector: FEEDBACK_SELECTOR, discardSelector: DISCARD_SELECTOR },
      { timeout: 15_000 },
    );
  }

  messagePosts() {
    return this.messagePostCount;
  }

  async waitForSendResult() {
    const handle = await this.page.waitForFunction(
      ({ toastSelector }) => {
        const status = window.__hermesVmsg?.status?.();
        if (status?.lastError) return { ok: false, error: status.lastError };
        const toast = document.querySelector(toastSelector);
        if (toast?.classList.contains("visible")) {
          if (toast.dataset.kind === "error") {
            return { ok: false, error: { stage: "ui", message: toast.textContent || "send failed" } };
          }
          if (toast.dataset.kind === "ok") return { ok: true };
        }
        return null;
      },
      { toastSelector: TOAST_SELECTOR },
      { timeout: 45_000 },
    );
    return handle.jsonValue();
  }
}
