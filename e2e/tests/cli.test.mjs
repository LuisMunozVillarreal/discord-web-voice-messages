import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const appDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

test("E2E CLI documents one-time login and autonomous send modes", () => {
  const result = spawnSync(process.execPath, ["e2e/cli.mjs", "--help"], {
    cwd: appDir,
    encoding: "utf8",
  });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /login.*one-time/i);
  assert.match(result.stdout, /e2e.*autonomous/i);
  assert.doesNotMatch(result.stdout, /token|password|cookie/i);
});
