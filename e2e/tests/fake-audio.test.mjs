import assert from "node:assert/strict";
import test from "node:test";

import { createFakeMicWav } from "../lib/fake-audio.mjs";

test("createFakeMicWav returns a deterministic two-second mono PCM WAV", () => {
  const first = createFakeMicWav();
  const second = createFakeMicWav();

  assert.deepEqual(first, second);
  assert.equal(first.toString("ascii", 0, 4), "RIFF");
  assert.equal(first.toString("ascii", 8, 12), "WAVE");
  assert.equal(first.readUInt16LE(22), 1);
  assert.equal(first.readUInt32LE(24), 48_000);
  assert.equal(first.readUInt16LE(34), 16);
  assert.equal(first.length, 44 + 48_000 * 2 * 2);
  assert.notEqual(first.subarray(44).every((byte) => byte === 0), true);
});
