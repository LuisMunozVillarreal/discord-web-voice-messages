import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

const appDir = path.resolve(import.meta.dirname, "../..");

function readJson(name) {
  return JSON.parse(fs.readFileSync(path.join(appDir, name), "utf8"));
}

test("the unpacked extension uses the public project name", () => {
  assert.equal(readJson("dist/manifest.json").name, "Discord Web Voice Messages");
});

test("extension version is synchronized across runtime and package artifacts", () => {
  const manifest = readJson("manifest.json");
  const packageJson = readJson("package.json");
  const lock = readJson("package-lock.json");
  const inject = fs.readFileSync(path.join(appDir, "inject.js"), "utf8");
  const changelog = fs.readFileSync(path.join(appDir, "CHANGELOG.md"), "utf8");
  const runtimeVersion = inject.match(/const VERSION = "([^"]+)";/)?.[1];
  const newestChangelogVersion = changelog.match(/^## \[([^\]]+)\]/m)?.[1];

  assert.equal(runtimeVersion, manifest.version);
  assert.equal(packageJson.version, manifest.version);
  assert.equal(lock.version, manifest.version);
  assert.equal(lock.packages[""].version, manifest.version);
  assert.equal(newestChangelogVersion, manifest.version);
});
