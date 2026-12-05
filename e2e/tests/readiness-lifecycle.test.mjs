import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";

const appDir = path.resolve(import.meta.dirname, "../..");

function loadBootstrap() {
  const source = fs.readFileSync(path.join(appDir, "content-bootstrap.js"), "utf8");
  const sandbox = {};
  sandbox.globalThis = sandbox;
  vm.runInNewContext(source, sandbox, { filename: "content-bootstrap.js" });
  return sandbox.__hermesVmsgBootstrap;
}

test("microphone UI is never disabled by recorder readiness", () => {
  const content = fs.readFileSync(path.join(appDir, "content.js"), "utf8");

  const buildButton = content.slice(
    content.indexOf("function buildButton()"),
    content.indexOf("function buildDiscardButton()"),
  );
  assert.doesNotMatch(buildButton, /setButtonReady|state\.ready|\.disabled\s*=/);
});

test("encoder script completion sends an explicit cross-world readiness signal", () => {
  const bootstrap = loadBootstrap();
  const messages = [];

  bootstrap.notifyAssetsLoaded({
    postMessage(message, target) { messages.push({ message, target }); },
  }, "chrome-extension://test/");

  assert.deepEqual(JSON.parse(JSON.stringify(messages)), [{
    message: {
      source: "hermes-vmsg",
      cmd: "assets-loaded",
      extensionBaseUrl: "chrome-extension://test/",
    },
    target: "*",
  }]);
});
