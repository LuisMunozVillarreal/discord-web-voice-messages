// Assemble a personal unpacked copy. No network calls or dependency scripts.
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const expected = {
  "LICENSE.md": "d2ce51ad73cb4c65926d8e0c30e90f29725f42d67a315036a4156233ffe1bd29",
  "OggOpusEncoder.wasm": "0329f6f157cda633f1a0c2cd021beecb23dc37f1dbc3f91b7eb64e03e7fb95f4",
  "OpusMediaRecorder.umd.js": "bcb406a8ed33ae1a2a1236707573efab3b62083823072187738ca8c46ffb3d7e",
  "encoderWorker.umd.js": "084c3fe284f45fb35e37652563fd8c72bb7b089c27e2acb72ab46d98008b241b"
};
const inputs = new Map();
for (const [name, hash] of Object.entries(expected)) {
  const bytes = await readFile(join(root, "node_modules", "opus-media-recorder", name));
  if (createHash("sha256").update(bytes).digest("hex") !== hash) {
    throw new Error(`Unexpected encoder file: ${name}`);
  }
  inputs.set(`vendor/opus-media-recorder/${name}`, bytes);
}
for (const name of ["manifest.json", "content-bootstrap.js", "content.js", "inject.js",
  "ogg-remux.js", "LICENSE", "THIRD_PARTY.md", "vendor/Vencord-notices.txt",
  "vendor/opus-media-recorder/notices/babel.txt",
  "vendor/opus-media-recorder/notices/detect-browser.txt",
  "vendor/opus-media-recorder/notices/emscripten-AUTHORS.txt",
  "vendor/opus-media-recorder/notices/emscripten.txt",
  "vendor/opus-media-recorder/notices/event-target-shim.txt",
  "vendor/opus-media-recorder/notices/libwebm-LICENSE.TXT.txt",
  "vendor/opus-media-recorder/notices/libwebm-PATENTS.TXT.txt",
  "vendor/opus-media-recorder/notices/musl.txt",
  "vendor/opus-media-recorder/notices/ogg-COPYING.txt",
  "vendor/opus-media-recorder/notices/opus-COPYING.txt",
  "vendor/opus-media-recorder/notices/process.txt",
  "vendor/opus-media-recorder/notices/speexdsp-COPYING.txt",
  "vendor/opus-media-recorder/notices/speexdsp-resampler.txt",
  "vendor/opus-media-recorder/notices/webpack.txt",
]) inputs.set(name, await readFile(join(root, name)));

// Refuse a stale or user-owned destination rather than mixing builds.
const dest = join(root, "dist");
await mkdir(dest);
for (const [name, bytes] of inputs) {
  const file = join(dest, name);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, bytes, { flag: "wx" });
}
console.log(`Built ${inputs.size} files in dist/`);
