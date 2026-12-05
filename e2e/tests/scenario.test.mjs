import { threadUrl } from "./fixture.mjs";
import assert from "node:assert/strict";
import test from "node:test";

import { runDiscardScenario, runVoiceMessageScenario } from "../lib/scenario.mjs";

function successfulDriver() {
  const calls = [];
  return {
    calls,
    async navigate(url) { calls.push(["navigate", url]); },
    currentUrl() { return threadUrl; },
    async isAuthenticated() { calls.push(["authenticated"]); return true; },
    async extensionStatus() { calls.push(["status"]); return { ready: true, version: "0.1.6" }; },
    async waitForExtension() { calls.push(["wait-status"]); return { ready: true, version: "0.1.6" }; },
    async messages() {
      calls.push(["messages"]);
      return calls.filter(([name]) => name === "messages").length === 1
        ? [{ id: "old", hasNativeVoiceMarker: true }]
        : [{ id: "old", hasNativeVoiceMarker: true }, { id: "new", hasNativeVoiceMarker: true }];
    },
    async screenshot(name) { calls.push(["screenshot", name]); },
    async assertMicPlacement() { calls.push(["placement"]); return { ok: true }; },
    async startRecording() { calls.push(["start"]); },
    async waitForAudioActivity() { calls.push(["audio"]); return { timer: "0:01", level: 0.4 }; },
    async stopRecording() { calls.push(["stop"]); },
    async waitForSendResult() { calls.push(["send-result"]); return { ok: true }; },
    async waitForMessagesAfter(ids) {
      calls.push(["wait-messages", ids]);
      return [{ id: "old", hasNativeVoiceMarker: true }, { id: "new", hasNativeVoiceMarker: true }];
    },
    async waitForPostedMessage() {
      calls.push(["posted-message"]);
      return { id: "new", hasNativeVoiceMarker: true, audioUrl: "https://cdn.discordapp.com/voice-message.ogg" };
    },
    async assertOggAudio(message) { calls.push(["ogg", message.id]); return { ok: true, magic: "OggS" }; },
  };
}

test("runVoiceMessageScenario records and confirms a new native voice message in the fixed thread", async () => {
  const driver = successfulDriver();
  const result = await runVoiceMessageScenario({ driver, threadUrl });
  assert.equal(result.message.id, "new");
  assert.equal(result.extension.version, "0.1.6");
  assert.deepEqual(driver.calls.map(([name]) => name), [
    "navigate", "authenticated", "wait-status", "messages", "screenshot", "placement",
    "start", "audio", "stop", "send-result", "wait-messages", "posted-message", "ogg", "screenshot",
  ]);
});

test("runVoiceMessageScenario fails before clicking when the persistent profile is logged out", async () => {
  const driver = successfulDriver();
  driver.currentUrl = () => "https://discord.com/login";
  driver.isAuthenticated = async () => false;
  await assert.rejects(() => runVoiceMessageScenario({ driver, threadUrl }), /persistent Discord profile is not authenticated/);
  assert.equal(driver.calls.some(([name]) => name === "start"), false);
});

test("runVoiceMessageScenario returns the durable extension error instead of losing a toast", async () => {
  const driver = successfulDriver();
  driver.waitForSendResult = async () => ({ ok: false, error: { stage: "upload", message: "upload rejected" } });
  await assert.rejects(
    () => runVoiceMessageScenario({ driver, threadUrl }),
    /upload: upload rejected/,
  );
});

test("runDiscardScenario deletes the recording without posting or adding a voice message", async () => {
  const driver = successfulDriver();
  driver.messagePosts = () => 0;
  driver.discardRecording = async () => { driver.calls.push(["discard"]); };
  driver.messages = async () => {
    driver.calls.push(["messages"]);
    return [{ id: "old", hasNativeVoiceMarker: true }];
  };
  const result = await runDiscardScenario({ driver, threadUrl });
  assert.equal(result.discarded, true);
  assert.equal(driver.calls.some(([name]) => name === "discard"), true);
  assert.equal(driver.calls.some(([name]) => name === "send-result"), false);
});
