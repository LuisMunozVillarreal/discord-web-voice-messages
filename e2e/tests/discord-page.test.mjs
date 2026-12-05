import { threadUrl } from "./fixture.mjs";
import assert from "node:assert/strict";
import test from "node:test";

import { assertDedicatedThread, findNewNativeVoiceMessage } from "../lib/discord-page.mjs";

test("assertDedicatedThread accepts only the configured Discord E2E thread", () => {
  assert.doesNotThrow(() => assertDedicatedThread(threadUrl, threadUrl));
  assert.throws(() => assertDedicatedThread(`${threadUrl.slice(0, -1)}3`, threadUrl),
    /refusing to operate outside the dedicated E2E thread/);
});

test("findNewNativeVoiceMessage requires a newly rendered Discord message with a native marker", () => {
  const beforeIds = ["chat-messages-channel-old"];
  const after = [
    { id: "chat-messages-channel-old", hasNativeVoiceMarker: true },
    { id: "chat-messages-channel-text", hasNativeVoiceMarker: false },
    { id: "chat-messages-channel-new", hasNativeVoiceMarker: true },
  ];

  assert.deepEqual(findNewNativeVoiceMessage(beforeIds, after), after[2]);
  assert.throws(
    () => findNewNativeVoiceMessage(beforeIds, after.slice(0, 2)),
    /no new Discord message with a native voice\/waveform marker appeared/,
  );
});
