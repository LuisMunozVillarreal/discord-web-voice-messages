import { threadUrl } from "./fixture.mjs";
import assert from "node:assert/strict";
import test from "node:test";

import { PlaywrightDiscordDriver, summarizePostedMessage } from "../lib/playwright-driver.mjs";

function fakePage() {
  return {
    async evaluate(fn) {
      const source = fn.toString();
      if (source.includes("__hermesVmsg")) return { ready: true, version: "test" };
      if (source.includes("chat-messages")) {
        return [
          { id: "old", hasNativeVoiceMarker: false },
          { id: "voice", hasNativeVoiceMarker: true },
        ];
      }
      throw new Error(`unexpected evaluation: ${source}`);
    },
  };
}

test("PlaywrightDiscordDriver waits for an authenticated Discord channel to hydrate", async () => {
  let hydrated = false;
  const page = {
    url: () => threadUrl,
    async waitForFunction() { hydrated = true; },
    locator() { return { async count() { return hydrated ? 1 : 0; } }; },
    async evaluate() { return false; },
  };
  const driver = new PlaywrightDiscordDriver({ page, threadUrl, recorder: null });
  assert.equal(await driver.isAuthenticated(), true);
});

test("PlaywrightDiscordDriver reads extension status and native voice markers from the page", async () => {
  const driver = new PlaywrightDiscordDriver({ page: fakePage(), threadUrl, recorder: null });
  assert.deepEqual(await driver.extensionStatus(), { ready: true, version: "test" });
  assert.deepEqual(await driver.messages(), [
    { id: "old", hasNativeVoiceMarker: false },
    { id: "voice", hasNativeVoiceMarker: true },
  ]);
});

test("PlaywrightDiscordDriver surfaces the extension error when recording does not start", async () => {
  const page = {
    url: () => threadUrl,
    locator(selector) {
      if (selector === "#hermes-vmsg-btn") {
        return { async waitFor() {}, async click() {} };
      }
      return {
        async waitFor() { throw new Error("timeout"); },
      };
    },
    async evaluate() {
      return {
        toast: "Microphone unavailable: Permission denied",
        status: { version: "0.1.14", ready: true },
      };
    },
  };
  const driver = new PlaywrightDiscordDriver({ page, threadUrl, recorder: null });

  await assert.rejects(
    () => driver.startRecording(),
    /Microphone unavailable: Permission denied/,
  );
});

test("PlaywrightDiscordDriver verifies the posted attachment has an Ogg container", async () => {
  const response = {
    ok() { return true; },
    async body() { return Buffer.from("OggS\x00\x02opus payload", "binary"); },
  };
  const page = {
    request: { async get() { return response; } },
  };
  const driver = new PlaywrightDiscordDriver({ page, threadUrl, recorder: null });

  const result = await driver.assertOggAudio({
    id: "voice",
    audioUrl: "https://cdn.discordapp.com/voice-message.ogg",
  });

  assert.deepEqual(result, { ok: true, magic: "OggS" });
});

test("summarizePostedMessage keeps the exact posted message and audio attachment identity", () => {
  assert.deepEqual(
    summarizePostedMessage({
      id: "123",
      flags: 8192,
      attachments: [{
        id: "456",
        filename: "voice-message.ogg",
        content_type: "audio/ogg",
        url: "https://cdn.discordapp.com/attachments/channel/456/voice-message.ogg",
      }],
    }),
    {
      id: "123",
      flags: 8192,
      hasNativeVoiceMarker: true,
      audioUrl: "https://cdn.discordapp.com/attachments/channel/456/voice-message.ogg",
      contentType: "audio/ogg",
      filename: "voice-message.ogg",
    },
  );
});

test("refuses to click Send after navigation away from the configured thread", async () => {
  const page = { url: () => `${threadUrl.slice(0, -1)}3` };
  const driver = new PlaywrightDiscordDriver({ page, threadUrl, recorder: null });
  await assert.rejects(() => driver.stopRecording(), /refusing to operate outside/);
});
