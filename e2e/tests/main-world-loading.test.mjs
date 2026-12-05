import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

const appDir = path.resolve(import.meta.dirname, "../..");

function manifest() {
  return JSON.parse(fs.readFileSync(path.join(appDir, "manifest.json"), "utf8"));
}

test("encoder and Discord bridge load natively in the MAIN world in deterministic order", () => {
  const main = manifest().content_scripts.find(({ world }) => world === "MAIN");

  assert.deepEqual(main?.js, [
    "vendor/opus-media-recorder/OpusMediaRecorder.umd.js",
    "vendor/opus-media-recorder/encoderWorker.umd.js",
    "ogg-remux.js",
    "inject.js",
  ]);
  assert.equal(main?.run_at, "document_start");
});

test("isolated UI scripts remain separate from the MAIN-world recorder runtime", () => {
  const isolated = manifest().content_scripts.find(({ world }) => !world || world === "ISOLATED");

  assert.deepEqual(isolated?.js, ["content-bootstrap.js", "content.js"]);
  assert.equal(isolated?.run_at, "document_start");
});
