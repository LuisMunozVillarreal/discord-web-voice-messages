import assert from "node:assert/strict";
import net from "node:net";
import test from "node:test";

import { startVnc } from "../lib/vnc.mjs";
import { startXvfb } from "../lib/xvfb.mjs";

function canConnect(port) {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ host: "127.0.0.1", port });
    socket.once("connect", () => {
      socket.destroy();
      resolve(true);
    });
    socket.once("error", reject);
  });
}

test("startVnc exposes an owned Xvfb display on localhost for one-time login", async (t) => {
  const xvfb = await startXvfb();
  t.after(() => xvfb.stop());
  const vnc = await startVnc({ display: xvfb.display });
  t.after(() => vnc.stop());

  assert.ok(vnc.port >= 5900);
  assert.equal(await canConnect(vnc.port), true);
});
