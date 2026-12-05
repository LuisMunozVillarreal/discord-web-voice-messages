import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";

const appDir = path.resolve(import.meta.dirname, "../..");

function loadDebugHandle() {
  const source = fs.readFileSync(path.join(appDir, "inject.js"), "utf8");
  const window = {
    addEventListener() {},
    postMessage() {},
    webpackChunkdiscord_app: null,
  };
  const sandbox = {
    window,
    document: {
      getElementById() { return null; },
      querySelectorAll() { return []; },
    },
    console: { log() {}, warn() {}, error() {} },
    setInterval() { return 1; },
    clearInterval() {},
    setTimeout() { return 1; },
    performance: { now() { return 0; } },
    URL,
  };
  vm.runInNewContext(source, sandbox, { filename: "inject.js" });
  return window.__hermesVmsg;
}

test("encoded Ogg/Opus uses matching MIME type and filename", () => {
  const debug = loadDebugHandle();

  assert.deepEqual(
    { ...debug.recordingFileMetadata("audio/ogg;codecs=opus") },
    {
      filename: "voice-message.ogg",
      mimeType: "audio/ogg;codecs=opus",
    },
  );
});

test("voice recorder requests a real Ogg/Opus encoder and extension-hosted WASM", () => {
  const debug = loadDebugHandle();

  assert.deepEqual(
    JSON.parse(JSON.stringify(debug.voiceRecorderConfig("chrome-extension://test/"))),
    {
      options: { mimeType: "audio/ogg;codecs=opus" },
      workerOptions: {
        OggOpusEncoderWasmPath:
          "chrome-extension://test/vendor/opus-media-recorder/OggOpusEncoder.wasm",
      },
    },
  );
});
