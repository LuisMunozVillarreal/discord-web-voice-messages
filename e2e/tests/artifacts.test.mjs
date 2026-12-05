import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { ArtifactRecorder, sanitizeDiagnostic } from "../lib/artifacts.mjs";

test("sanitizeDiagnostic removes token, cookie, authorization, and password values", () => {
  const raw =
    "Authorization: Bearer abc.def.ghi token=secret123 cookie=session=secret password: hunter2 safe text";
  const sanitized = sanitizeDiagnostic(raw);

  assert.equal(sanitized.includes("abc.def.ghi"), false);
  assert.equal(sanitized.includes("secret123"), false);
  assert.equal(sanitized.includes("session=secret"), false);
  assert.equal(sanitized.includes("hunter2"), false);
  assert.match(sanitized, /safe text/);
  assert.match(sanitized, /\[REDACTED\]/);
});

test("ArtifactRecorder writes sanitized browser events and a report without profile data", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "discord-vmsg-artifacts-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const recorder = await ArtifactRecorder.create(root, "e2e");

  await recorder.event("console.error", "token=do-not-write");
  await recorder.writeReport({ status: "failed", detail: "password=hunter2" });

  const events = await fs.readFile(path.join(recorder.runDir, "browser-events.jsonl"), "utf8");
  const report = await fs.readFile(path.join(recorder.runDir, "report.json"), "utf8");
  assert.equal(events.includes("do-not-write"), false);
  assert.equal(report.includes("hunter2"), false);
  assert.match(events, /console\.error/);
  assert.match(report, /failed/);
});
