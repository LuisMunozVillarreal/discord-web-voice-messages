/**
 * Hermes — Discord Web Voice Messages
 * Page-world bridge script (injected by content.js, runs in the MAIN world).
 *
 * What it does:
 *  1. Captures Discord's webpack/rspack `require` (the module runtime `T`).
 *     Discord web is now an Rspack build (bundler=rspack): chunks are
 *     [chunkIds, modules, executeFn?] and the runtime pushes them through
 *     `webpackChunkdiscord_app.push`. The executeFn receives the runtime
 *     itself, so pushing a chunk with an empty module map and a callback is a
 *     reliable, immediate way to get the require — even on an already-loaded
 *     page (no need to wait for future chunk loads). Fallbacks: hooking
 *     future pushes and wrapping already-retained factories.
 *  2. Lazily finds the internal modules needed to send a *native* voice
 *     message (waveform bubble): CloudUpload, RestAPI, Constants,
 *     SnowflakeUtils and SelectedChannelStore. Predicates are Vencord's own
 *     (src/webpack/common/* and src/plugins/voiceMessages/index.tsx).
 *  3. On command from the content script: records mic audio (MediaRecorder),
 *     computes the waveform (RMS bins, base64), uploads the audio through
 *     Discord's CloudUpload and posts the message with the voice-message flag
 *     (flags: 1 << 13) — the exact payload shape of Vencord's VoiceMessages
 *     plugin.
 *
 * Everything here runs in the page world: it must, because webpack globals and
 * getUserMedia permissions live there.
 *
 * NOTE: this hooks Discord's *internal* modules, which change across Discord
 * releases. If a Discord update breaks them, the button reports "not ready"
 * instead of doing something wrong.
 */
(() => {
  "use strict";

  const CHANNEL = "hermes-vmsg";
  const VERSION = "0.1.23";
  let extensionBaseUrl = "";

  console.log("[hermes-vmsg] v" + VERSION + " boot");

  // ---------------------------------------------------------------------------
  // Cross-world bridge (page world -> isolated world).
  // ---------------------------------------------------------------------------
  function emit(type, message, details) {
    try {
      window.postMessage({ source: CHANNEL, type, message, ...(details || {}) }, "*");
    } catch {
      /* page may be mid-unload */
    }
  }

  // ---------------------------------------------------------------------------
  // 1. Webpack/rspack require capture.
  // ---------------------------------------------------------------------------
  let wreq = null;
  let captureAttempts = 0;
  const runtimes = new Map();

  function registerRuntime(require) {
    if (typeof require !== "function" || !require.c || !require.m || runtimes.has(require)) return;
    runtimes.set(require, Object.fromEntries(Object.keys(PREDICATES).map((name) => [name, null])));
    wrapRuntimeFactories(require);
  }

  /**
   * Try to obtain the module runtime. Rspack format (current Discord web):
   *   push([chunkIds, modules, executeFn]) and executeFn is called with the
   *   runtime T. The chunkIds must contain an id not yet loaded, so we use a
   *   fresh unique id per attempt (installedChunks[A[id]] gets set to 0 after
   *   the first push and would skip processing on a repeat id).
   * Also tries the classic webpack-5 entry format as a fallback.
   */
  function captureRequire() {
    const wc = window.webpackChunkdiscord_app;
    if (!wc || typeof wc.push !== "function") {
      console.log("[hermes-vmsg] capture: no webpackChunkdiscord_app yet");
      return false;
    }

    const fakeId = "__hermes_vmsg_capture_" + Date.now() + "_" + captureAttempts++;
    try {
      // A single push can invoke callbacks from several chained runtimes.
      // Collect all of them before choosing a coherent module set.
      wc.push([[fakeId], {}, registerRuntime]);
      tryResolveModules();
      if (wreq) return true;
    } catch (error) {
      console.error("[hermes-vmsg] capture (rspack) failed:", error);
    }

    // Webpack-5 fallback: entry module ids are executed with the real require.
    try {
      const fakeModuleId = fakeId + "_m";
      const pushed = wc.push([[], { [fakeModuleId]: (m, e, r) => { m.exports = r; } }, [[fakeModuleId]]]);
      const maybe = pushed && (pushed[0] || {})[fakeModuleId];
      if (maybe && typeof maybe === "function" && maybe.c && maybe.m) {
        registerRuntime(maybe);
        tryResolveModules();
        return true;
      }
    } catch {
      /* ignore */
    }
    return false;
  }

  /**
   * After capture, wrap the factories in the runtime's own module map so any
   * lazy module execution later goes through our wrapper (belt & suspenders).
   */
  function wrapRuntimeFactories(require) {
    if (require.__hermesVmsgWrappedMap) return;
    require.__hermesVmsgWrappedMap = true;
    try {
      const m = require.m || {};
      for (const id in m) m[id] = wrapFactory(m[id]);
    } catch {
      /* ignore */
    }
  }

  /**
   * Safety net: wrap module factories so the first factory call yields the
   * require (Vencord's fallback strategy). Covers both chunks pushed in the
   * future and chunks already retained in the global array — the array keeps
   * every pushed chunk, and the factories in it are the same function objects
   * the runtime stores in T.m.
   */
  function wrapFactory(factory) {
    if (typeof factory !== "function" || factory.__hermesVmsgWrapped) return factory;
    const wrapper = function (module, exports, require) {
      registerRuntime(require);
      return factory.call(this, module, exports, require);
    };
    wrapper.__hermesVmsgWrapped = true;
    return wrapper;
  }

  function hookFutureChunks() {
    const wc = window.webpackChunkdiscord_app;
    if (!wc || wc.__hermesVmsgHooked) return;
    wc.__hermesVmsgHooked = true;
    const originalPush = wc.push.bind(wc);
    wc.push = (chunk) => {
      const modules = chunk && chunk[1];
      if (modules) {
        for (const id in modules) modules[id] = wrapFactory(modules[id]);
      }
      const result = originalPush(chunk);
      if (wreq) scanCache();
      return result;
    };
  }

  function wrapRetainedChunks() {
    const wc = window.webpackChunkdiscord_app;
    if (!wc) return;
    for (const chunk of wc) {
      const modules = chunk && chunk[1];
      if (!modules) continue;
      for (const id in modules) modules[id] = wrapFactory(modules[id]);
    }
  }

  // ---------------------------------------------------------------------------
  // 2. Internal module lookup (Vencord's own predicates).
  // ---------------------------------------------------------------------------
  let modules = {
    CloudUpload: null,
    RestAPI: null,
    Constants: null,
    SnowflakeUtils: null,
    SelectedChannelStore: null,
  };

  function isRspackLazyExportGetter(value) {
    if (typeof value !== "function") return false;
    const source = Function.prototype.toString.call(value);
    return source.length < 80 && /=>\w+\.get\(\w+,\w+\)/.test(source);
  }

  const PREDICATES = {
    // Vencord: findLazy(m => m.prototype?.trackUploadFinished)
    CloudUpload: (m) => m && m.prototype && typeof m.prototype.trackUploadFinished === "function",
    // Vencord (current build): REST client exposes the full HTTP verb set.
    // Requiring post/get as well prevents matching a partial del/put helper.
    RestAPI: (m) =>
      m && typeof m === "object" &&
      typeof m.del === "function" && !isRspackLazyExportGetter(m.del) &&
      typeof m.get === "function" && !isRspackLazyExportGetter(m.get) &&
      typeof m.post === "function" && !isRspackLazyExportGetter(m.post) &&
      typeof m.put === "function" && !isRspackLazyExportGetter(m.put),
    // Vencord (current build): mapMangledModuleLazy('ME:"/users/@me"') — export names
    // are mangled, so match the endpoints object itself (found nested, e.g. exports.A).
    Constants: (m) =>
      m && typeof m === "object" &&
      typeof m.MESSAGES === "function" &&
      typeof m.CHANNELS === "function" &&
      typeof m.GUILDS === "function" &&
      typeof m.USERS === "function",
    // Vencord: waitFor(["fromTimestamp", "extractTimestamp"])
    SnowflakeUtils: (m) =>
      m &&
      typeof m.fromTimestamp === "function" && !isRspackLazyExportGetter(m.fromTimestamp) &&
      typeof m.extractTimestamp === "function" && !isRspackLazyExportGetter(m.extractTimestamp),
    // Vencord: waitForStore("SelectedChannelStore") -> byStoreName
    SelectedChannelStore: (m) =>
      m && typeof m.getChannelId === "function" && m.constructor && m.constructor.displayName === "SelectedChannelStore",
  };

  function scanCache() {
    // Never combine exports from independent runtimes. Keep a complete selected
    // runtime stable even when later callbacks belong to an auxiliary runtime.
    if (allModulesFound()) return;
    let bestCount = Object.values(modules).filter(Boolean).length;
    for (const [require, found] of runtimes) {
      scanRuntimeCache(require, found);
      const count = Object.values(found).filter(Boolean).length;
      if (!wreq || count > bestCount) {
        wreq = require;
        modules = found;
        bestCount = count;
      }
      if (allModulesFound()) break;
    }
  }

  const scanOffsets = new WeakMap();
  const CACHE_SCAN_LIMIT = 10000;

  function scanRuntimeCache(require, modules) {
    const cache = require.c || {};
    const ids = Object.keys(cache);
    const start = (scanOffsets.get(require) || 0) % (ids.length || 1);
    const count = Math.min(ids.length, CACHE_SCAN_LIMIT);
    scanOffsets.set(require, (start + count) % (ids.length || 1));
    for (let index = 0; index < count; index++) {
      try {
        const mod = cache[ids[(start + index) % ids.length]];
        // Current Rspack caches omit loaded; only an explicit false marks an
        // unfinished module. Keep unreadable entries isolated by the catch below.
        if (!mod || mod.loaded === false) continue;
        const exports = mod.exports;
        if (exports == null) continue;
        for (const name of Object.keys(PREDICATES)) {
          if (modules[name]) continue;
          // Prefer first-level exports over aggregate Rspack namespaces.
          if (typeof exports === "object") {
            for (const nestedKey of Object.keys(exports)) {
              try {
                const nested = exports[nestedKey];
                if (nested && PREDICATES[name](nested)) {
                  modules[name] = nested;
                  break;
                }
              } catch { /* A lazy export may not be initialized yet. */ }
            }
          }
          if (!modules[name] && PREDICATES[name](exports)) {
            modules[name] = exports;
          }
        }
      } catch { /* One unreadable cache entry must not block other runtimes. */ }
    }
  }

  let scanTimer = null;
  let encoderAssetsLoaded = false;

  function tryResolveModules() {
    scanCache();
    if (allModulesFound()) {
      clearInterval(scanTimer);
      scanTimer = null;
      if (runtimeReady()) emit("ready");
    } else if (!scanTimer) {
      // App modules (CloudUpload, stores) evaluate only after login/UI loads;
      // keep scanning until they show up.
      scanTimer = setInterval(() => {
        scanCache();
        if (allModulesFound()) {
          clearInterval(scanTimer);
          scanTimer = null;
          if (runtimeReady()) emit("ready");
        }
      }, 2000);
    }
  }

  function allModulesFound() {
    return Object.values(modules).every(Boolean);
  }

  function recorderAssetsReady() {
    return encoderAssetsLoaded;
  }

  function runtimeReady() {
    return allModulesFound() && recorderAssetsReady();
  }

  function missingModules() {
    return Object.entries(modules)
      .filter(([, value]) => !value)
      .map(([name]) => name)
      .join(", ");
  }

  async function waitForDiscordInternals(timeoutMs = 10_000) {
    const deadline = Date.now() + timeoutMs;
    while (!allModulesFound() && Date.now() < deadline) {
      if (!allModulesFound()) captureRequire();
      if (wreq) tryResolveModules();
      if (!allModulesFound()) {
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
    }
    return allModulesFound();
  }

  // ---------------------------------------------------------------------------
  // 3. Recording (MediaRecorder, like Discord's own web voice input).
  // ---------------------------------------------------------------------------
  let mediaRecorder = null;
  let chunks = [];
  let streamTracks = [];
  let levelContext = null;
  let levelSource = null;
  let levelTimer = null;
  let recordingStartedAt = 0;

  function recordingFileMetadata(mimeType) {
    const resolvedMimeType = mimeType || "audio/webm;codecs=opus";
    const containerType = resolvedMimeType.split(";", 1)[0].trim().toLowerCase();
    const extensions = {
      "audio/webm": ".webm",
      "audio/ogg": ".ogg",
      "audio/mp4": ".m4a",
    };
    return {
      filename: "voice-message" + (extensions[containerType] || ".webm"),
      mimeType: resolvedMimeType,
    };
  }

  function voiceRecorderConfig(extensionBaseUrl) {
    return {
      options: { mimeType: "audio/ogg;codecs=opus" },
      workerOptions: {
        OggOpusEncoderWasmPath: new URL(
          "vendor/opus-media-recorder/OggOpusEncoder.wasm",
          extensionBaseUrl,
        ).href,
      },
    };
  }

  function calculateInputLevel(samples) {
    let sumSquares = 0;
    for (const sample of samples) {
      const normalized = (sample - 128) / 128;
      sumSquares += normalized * normalized;
    }
    const rms = Math.sqrt(sumSquares / samples.length);
    // Typical speech RMS is well below 1. Amplify for useful visual range.
    return Math.min(1, rms * 7);
  }

  async function startLevelMonitor(stream) {
    stopLevelMonitor();
    recordingStartedAt = performance.now();
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      levelContext = new AudioCtx();
      if (levelContext.state === "suspended") await levelContext.resume();
      const analyser = levelContext.createAnalyser();
      analyser.fftSize = 512;
      analyser.smoothingTimeConstant = 0.55;
      levelSource = levelContext.createMediaStreamSource(stream);
      levelSource.connect(analyser);
      const samples = new Uint8Array(analyser.fftSize);
      levelTimer = setInterval(() => {
        analyser.getByteTimeDomainData(samples);
        const level = calculateInputLevel(samples);
        emit("recording-progress", null, {
          elapsedMs: Math.max(0, performance.now() - recordingStartedAt),
          level,
        });
      }, 100);
    } catch (error) {
      console.warn("[hermes-vmsg] live level monitor unavailable", error);
      // Timer still gives useful feedback even when Web Audio is unavailable.
      levelTimer = setInterval(() => {
        emit("recording-progress", null, {
          elapsedMs: Math.max(0, performance.now() - recordingStartedAt),
          level: 0,
        });
      }, 100);
    }
  }

  function stopLevelMonitor() {
    if (levelTimer) clearInterval(levelTimer);
    levelTimer = null;
    if (levelSource) {
      try { levelSource.disconnect(); } catch { /* already disconnected */ }
    }
    levelSource = null;
    if (levelContext) {
      levelContext.close().catch(() => {});
    }
    levelContext = null;
  }

  async function startRecording() {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true },
    });
    try {
      chunks = [];
      if (!window.OpusMediaRecorder || !extensionBaseUrl) {
        throw new Error("Ogg/Opus recorder assets are unavailable");
      }
      const { options, workerOptions } = voiceRecorderConfig(extensionBaseUrl);
      mediaRecorder = new window.OpusMediaRecorder(stream, options, workerOptions);
      mediaRecorder.ondataavailable = (event) => {
        if (event.data && event.data.size > 0) chunks.push(event.data);
      };
      mediaRecorder.start(250);
      streamTracks = stream.getTracks();
      await startLevelMonitor(stream);
      emit("recording", null, { elapsedMs: 0, level: 0 });
    } catch (error) {
      stream.getTracks().forEach((track) => track.stop());
      stopLevelMonitor();
      mediaRecorder = null;
      throw error;
    }
  }

  function stopRecording() {
    return new Promise((resolve, reject) => {
      if (!mediaRecorder) return reject(new Error("Not recording"));
      const recorder = mediaRecorder;
      mediaRecorder.onstop = async () => {
        const recordedMimeType = recorder.mimeType || chunks.find((chunk) => chunk.type)?.type;
        const encodedBlob = new Blob(chunks, {
          type: recordingFileMetadata(recordedMimeType).mimeType,
        });
        stopLevelMonitor();
        streamTracks.forEach((track) => track.stop());
        streamTracks = [];
        mediaRecorder = null;
        try {
          if (!window.HermesOggRemux) throw new Error("Ogg remuxer is unavailable");
          const blob = await window.HermesOggRemux.remuxBlob(encodedBlob);
          emit("stopped");
          resolve(blob);
        } catch (error) {
          reject(error);
        }
      };
      try {
        mediaRecorder.stop();
      } catch (error) {
        stopLevelMonitor();
        streamTracks.forEach((track) => track.stop());
        streamTracks = [];
        mediaRecorder = null;
        reject(error);
      }
    });
  }

  // ---------------------------------------------------------------------------
  // 4. Waveform: RMS bins -> base64 (same algorithm family as Vencord).
  // ---------------------------------------------------------------------------
  async function computeWaveform(blob) {
    const arrayBuffer = await blob.arrayBuffer();
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    const audioContext = new AudioCtx();
    try {
      const audioBuffer = await audioContext.decodeAudioData(arrayBuffer);
      const channelData = audioBuffer.getChannelData(0);
      const binCount = Math.min(256, Math.max(32, Math.floor(audioBuffer.duration * 10)));
      const samplesPerBin = Math.max(1, Math.floor(channelData.length / binCount));
      const bins = new Uint8Array(binCount);

      for (let bin = 0; bin < binCount; bin++) {
        let sumSquares = 0;
        const start = bin * samplesPerBin;
        for (let sample = 0; sample < samplesPerBin; sample++) {
          const value = channelData[start + sample] || 0;
          sumSquares += value * value;
        }
        bins[bin] = Math.min(255, Math.floor(Math.sqrt(sumSquares / samplesPerBin) * 255));
      }

      // Normalize with easing so quiet clips still render a visible waveform.
      const maxBin = Math.max(...bins);
      if (maxBin > 0) {
        const ratio = 1 + (255 / maxBin - 1) * Math.min(1, 100 * Math.pow(maxBin / 255, 3));
        for (let i = 0; i < bins.length; i++) {
          bins[i] = Math.min(255, Math.floor(bins[i] * ratio));
        }
      }

      let binary = "";
      for (let i = 0; i < bins.length; i++) binary += String.fromCharCode(bins[i]);

      return { waveform: btoa(binary), duration: audioBuffer.duration };
    } finally {
      audioContext.close();
    }
  }

  // ---------------------------------------------------------------------------
  // 5. Send as a native voice message (payload mirrors Vencord's plugin).
  // ---------------------------------------------------------------------------
  function resolveMessageEndpoint(Constants, channelId) {
    // Vencord's canonical shape is Constants.Endpoints.MESSAGES(channelId),
    // but our nested Rspack scan may already return the Endpoints object. Only
    // select .Endpoints when that nested value itself exposes MESSAGES; checking
    // .Endpoints for mere truthiness can accidentally select an unrelated route.
    let messageEndpoint;
    try {
      if (Constants && Constants.Endpoints && typeof Constants.Endpoints.MESSAGES === "function") {
        messageEndpoint = Constants.Endpoints.MESSAGES(channelId);
      } else if (Constants && typeof Constants.MESSAGES === "function") {
        messageEndpoint = Constants.MESSAGES(channelId);
      }
    } catch (error) {
      console.warn("[hermes-vmsg] Discord endpoint resolver failed; using stable route", error);
    }
    // RestAPI accepts Discord API-relative routes. This public API path is stable
    // and avoids making native voice sending depend on a mangled constants export.
    return typeof messageEndpoint === "string" && messageEndpoint
      ? messageEndpoint
      : "/channels/" + channelId + "/messages";
  }

  async function sendVoiceMessage(blob) {
    emit("sending");
    if (!(await waitForDiscordInternals())) {
      emit("error", "Discord internals did not become available in time");
      return;
    }

    const { CloudUpload, RestAPI, Constants, SnowflakeUtils, SelectedChannelStore } = modules;

    let meta;
    try {
      meta = await computeWaveform(blob);
    } catch (error) {
      emit("error", "Could not decode recording: " + (error && error.message ? error.message : error));
      return;
    }

    const channelId = SelectedChannelStore.getChannelId();
    if (!channelId) {
      emit("error", "No channel selected");
      return;
    }

    const messageEndpoint = resolveMessageEndpoint(Constants, channelId);

    const upload = new CloudUpload(
      {
        file: new File(
          [blob],
          recordingFileMetadata(blob.type).filename,
          { type: recordingFileMetadata(blob.type).mimeType },
        ),
        isThumbnail: false,
        platform: 1, // CloudUploadPlatform.WEB
      },
      channelId
    );

    upload.on("complete", () => {
      try {
        const request = RestAPI.post({
          url: messageEndpoint,
          body: {
            flags: 1 << 13, // MessageFlag.VOICE_MESSAGE
            channel_id: channelId,
            content: "",
            nonce: SnowflakeUtils.fromTimestamp(Date.now()),
            sticker_ids: [],
            type: 0,
            attachments: [
              {
                id: "0",
                filename: upload.filename,
                uploaded_filename: upload.uploadedFilename,
                waveform: meta.waveform,
                duration_secs: meta.duration,
              },
            ],
          },
        });
        Promise.resolve(request)
          .then(() => emit("sent"))
          .catch((error) =>
            emit("error", "Message send failed: " + (error && error.message ? error.message : error))
          );
      } catch (error) {
        emit("error", "Message send failed: " + (error && error.message ? error.message : error));
      }
    });

    upload.on("error", (error) =>
      emit("error", "Upload failed: " + (error && error.message ? error.message : error))
    );

    upload.upload();
  }

  // ---------------------------------------------------------------------------
  // 6. Command handling (isolated world -> here).
  // ---------------------------------------------------------------------------
  let recording = false;
  let transitioning = false;

  async function handleStart() {
    if (recording || transitioning) return;
    if (!recorderAssetsReady() || !window.OpusMediaRecorder || !extensionBaseUrl) {
      emit("error", "Voice recorder assets are unavailable — reload the extension page");
      return;
    }
    transitioning = true;
    try {
      await startRecording();
      recording = true;
    } catch (error) {
      emit("error", "Microphone unavailable: " + (error && error.message ? error.message : error));
    } finally {
      transitioning = false;
    }
  }

  async function handleSend() {
    if (!recording || transitioning) return;
    transitioning = true;
    try {
      const blob = await stopRecording();
      recording = false;
      await sendVoiceMessage(blob);
    } catch (error) {
      emit("error", "Recording failed: " + (error && error.message ? error.message : error));
    } finally {
      transitioning = false;
    }
  }

  async function handleDiscard() {
    if (!recording || transitioning) return;
    transitioning = true;
    try {
      await stopRecording();
      recording = false;
      chunks = [];
      emit("discarded");
    } catch (error) {
      emit("error", "Could not delete recording: " + (error && error.message ? error.message : error));
    } finally {
      transitioning = false;
    }
  }

  window.addEventListener("message", (event) => {
    const data = event.data;
    if (!data || data.source !== CHANNEL || !data.cmd) return;
    switch (data.cmd) {
      case "assets-loaded":
        extensionBaseUrl = typeof data.extensionBaseUrl === "string" ? data.extensionBaseUrl : "";
        encoderAssetsLoaded = Boolean(extensionBaseUrl && window.OpusMediaRecorder);
        if (runtimeReady()) emit("ready");
        else emit("not-ready", "Voice recorder is still loading");
        break;
      case "start":
        handleStart();
        break;
      case "send":
        handleSend();
        break;
      case "discard":
        handleDiscard();
        break;
      case "status":
        // Retry capture in case the runtime was missing or a retry would help.
        if (!allModulesFound()) captureRequire();
        if (wreq) tryResolveModules();
        if (runtimeReady()) emit("ready");
        else emit("not-ready", "Voice recorder is still loading");
        break;
    }
  });

  // ---------------------------------------------------------------------------
  // Boot: hook early and keep retrying until the runtime is captured.
  // ---------------------------------------------------------------------------
  hookFutureChunks();
  wrapRetainedChunks();

  const bootTimer = setInterval(() => {
    const wc = window.webpackChunkdiscord_app;
    if (wc) {
      hookFutureChunks();
      wrapRetainedChunks();
    }
    if (!wreq) {
      captureRequire();
    } else {
      clearInterval(bootTimer);
    }
  }, 1000);
  setTimeout(() => clearInterval(bootTimer), 120000);

  // Expose a small debug handle (console: __hermesVmsg.status()).
  window.__hermesVmsg = {
    recordingFileMetadata,
    voiceRecorderConfig,
    status: () => {
      if (!allModulesFound()) captureRequire();
      if (wreq) tryResolveModules();
      const icon = document.getElementById("hermes-vmsg-btn");
      const iconRect = icon ? icon.getBoundingClientRect() : null;
      return {
        version: VERSION,
        ready: runtimeReady(),
        encoderAssetsLoaded,
        extensionBaseUrlReceived: Boolean(extensionBaseUrl),
        opusRecorderPresent: Boolean(window.OpusMediaRecorder),
        captured: Boolean(wreq),
        totalModules: wreq ? Object.keys(wreq.c || {}).length : -1,
        factoryCount: wreq ? Object.keys(wreq.m || {}).length : -1,
        ui: {
          iconPresent: Boolean(icon),
          iconVisible: Boolean(iconRect && iconRect.width > 0 && iconRect.height > 0),
          placement: icon ? icon.dataset.placement || "unknown" : null,
          iconRect: iconRect ? {
            left: Math.round(iconRect.left),
            top: Math.round(iconRect.top),
            width: Math.round(iconRect.width),
            height: Math.round(iconRect.height),
          } : null,
          textboxes: document.querySelectorAll('[role="textbox"][contenteditable="true"]').length,
          composerButtons: document.querySelectorAll('form button, [class*="channelTextArea"] button').length,
          feedbackPresent: Boolean(document.getElementById("hermes-vmsg-feedback")),
          recording,
        },
        endpointResolver: {
          nestedMessages: Boolean(modules.Constants && modules.Constants.Endpoints && typeof modules.Constants.Endpoints.MESSAGES === "function"),
          directMessages: Boolean(modules.Constants && typeof modules.Constants.MESSAGES === "function"),
          stableRouteFallback: true,
        },
        restAPI: modules.RestAPI ? {
          keys: Object.keys(modules.RestAPI).sort(),
          postName: modules.RestAPI.post && modules.RestAPI.post.name || null,
          postArity: modules.RestAPI.post && modules.RestAPI.post.length,
          postSource: modules.RestAPI.post
            ? Function.prototype.toString.call(modules.RestAPI.post).slice(0, 240)
            : null,
        } : null,
        modules: Object.fromEntries(
          Object.entries(modules).map(([name, value]) => [name, Boolean(value)])
        ),
      };
    },
  };
})();
