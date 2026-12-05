import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";

const appDir = path.resolve(import.meta.dirname, "../..");

function loadRemuxer() {
  const source = fs.readFileSync(path.join(appDir, "ogg-remux.js"), "utf8");
  const sandbox = { Uint8Array, ArrayBuffer, DataView, Blob };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(source, sandbox, { filename: "ogg-remux.js" });
  return sandbox.HermesOggRemux;
}

function opusHead() {
  const packet = new Uint8Array(19);
  packet.set(new TextEncoder().encode("OpusHead"));
  packet[8] = 1;
  packet[9] = 1;
  packet[12] = 0x80;
  packet[13] = 0xbb;
  return packet;
}

function opusTags() {
  return new TextEncoder().encode("OpusTags\x00\x00\x00\x00\x00\x00\x00\x00");
}

test("remuxOgg groups 20 ms Opus packets into Android-compatible one-second pages", () => {
  const remuxer = loadRemuxer();
  const audioPackets = [
    ...Array.from({ length: 120 }, () => Uint8Array.from([0xf8, 0xff, 0xfe])),
    new Uint8Array(0),
  ];
  const source = remuxer.buildOgg([opusHead(), opusTags(), ...audioPackets], { packetsPerPage: 31 });

  const remuxed = remuxer.remuxOgg(source);
  const pages = remuxer.parseOggPages(remuxed);

  assert.equal(pages.length, 5);
  assert.deepEqual(Array.from(pages.slice(2).map(({ completedPackets }) => completedPackets)), [50, 50, 20]);
  assert.deepEqual(Array.from(pages.slice(2).map(({ granulePosition }) => Number(granulePosition))), [48000, 96000, 115200]);
  assert.equal(pages[0].headerType, 2);
  assert.equal(pages.at(-1).headerType, 4);
});
