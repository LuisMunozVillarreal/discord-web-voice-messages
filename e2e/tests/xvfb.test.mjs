import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

import { startXvfb } from "../lib/xvfb.mjs";

test("startXvfb owns an isolated display and cleans it up", async (t) => {
  const xvfb = await startXvfb();
  t.after(() => xvfb.stop());

  assert.match(xvfb.display, /^:\d+$/);
  assert.equal(fs.existsSync(xvfb.socketPath), true);

  await xvfb.stop();
  assert.equal(fs.existsSync(xvfb.socketPath), false);
});
