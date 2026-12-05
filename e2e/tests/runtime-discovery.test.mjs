import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import vm from "node:vm";

const source = fs.readFileSync(new URL("../../inject.js", import.meta.url), "utf8");

function runtime(values = {}, cacheSize = 0, factoryCount = 0) {
  const require = () => { throw new Error("Discovery must not execute factories"); };
  require.c = Object.fromEntries(Array.from({ length: cacheSize }, (_, id) => [id, { loaded: true, exports: {} }]));
  require.m = Object.fromEntries(Array.from({ length: factoryCount }, (_, id) => [id, () => require()]));
  for (const [id, value] of Object.entries(values)) require.c[id] = { loaded: true, exports: { value } };
  return require;
}

function discordModules() {
  class CloudUpload { trackUploadFinished() {} }
  class SelectedChannelStore { getChannelId() { return "channel"; } }
  SelectedChannelStore.displayName = "SelectedChannelStore";
  return {
    CloudUpload,
    RestAPI: { get() {}, post() {}, put() {}, del() {} },
    Constants: { MESSAGES() {}, CHANNELS() {}, GUILDS() {}, USERS() {} },
    SnowflakeUtils: { fromTimestamp() {}, extractTimestamp() {} },
    SelectedChannelStore: new SelectedChannelStore(),
  };
}

function loadBridge(runtimes) {
  const messages = [];
  const intervals = new Map();
  let listener;
  let timer = 0;
  const chunks = [];
  chunks.push = (chunk) => {
    if (typeof chunk[2] === "function") for (const require of runtimes) chunk[2](require);
    return Array.prototype.push.call(chunks, chunk);
  };
  const window = {
    webpackChunkdiscord_app: chunks,
    OpusMediaRecorder() {},
    addEventListener(type, callback) { if (type === "message") listener = callback; },
    postMessage(message) { messages.push(message); },
  };
  const sandbox = {
    window,
    document: { getElementById() { return null; }, querySelectorAll() { return []; } },
    console: { log() {}, warn() {}, error() {} },
    setInterval(callback) { intervals.set(++timer, callback); return timer; },
    clearInterval(id) { intervals.delete(id); },
    setTimeout() { throw new Error("Unexpected wait for missing Discord internals"); },
    URL,
  };
  // Keep timers deterministic, but exercise the real bridge and send-time waiter.
  sandbox.setTimeout = (callback, delay) => {
    if (delay === 120000) return ++timer;
    throw new Error("Unexpected wait for missing Discord internals");
  };
  vm.runInNewContext(source.replace(/\}\)\(\);\s*$/, "window.testWaitForInternals = waitForDiscordInternals; })();"), sandbox);
  const command = (cmd) => listener({ data: { source: "hermes-vmsg", cmd, extensionBaseUrl: "chrome-extension://test/" } });
  command("assets-loaded");
  return { window, messages, command, intervals };
}

test("discovers populated cache records without a loaded flag", async () => {
  const require = runtime(discordModules());
  for (const mod of Object.values(require.c)) delete mod.loaded;
  const bridge = loadBridge([require]);
  const status = bridge.window.__hermesVmsg.status();
  assert.equal(status.ready, true);
  assert.ok(Object.values(status.modules).every(Boolean));
  assert.equal(await bridge.window.testWaitForInternals(), true);
});

test("explicitly unfinished records stay hidden until loaded becomes true", () => {
  const require = runtime(discordModules());
  for (const mod of Object.values(require.c)) mod.loaded = false;
  const bridge = loadBridge([require]);
  const pending = bridge.window.__hermesVmsg.status();
  assert.equal(pending.ready, false);
  assert.ok(Object.values(pending.modules).every((found) => !found));
  for (const mod of Object.values(require.c)) mod.loaded = true;
  assert.equal(bridge.window.__hermesVmsg.status().ready, true);
});

test("missing loaded flags retain lazy export error isolation", () => {
  const require = runtime();
  let unreadableReads = 0;
  require.c.bad = Object.defineProperty({}, "exports", {
    get() { unreadableReads++; throw new Error("Uninitialized module"); },
  });
  require.c.lazy = { exports: Object.defineProperty({}, "broken", {
    enumerable: true,
    get() { unreadableReads++; throw new Error("Uninitialized export"); },
  }) };
  require.c.empty = { exports: null };
  require.c.missing = {};
  require.c.primitive = { exports: "not a module" };
  Object.assign(require.c, runtime(discordModules()).c);
  for (const mod of Object.values(require.c)) delete mod.loaded;
  const { window } = loadBridge([require]);
  assert.equal(window.__hermesVmsg.status().ready, true);
  assert.ok(unreadableReads > 0);
});

test("cache scans are bounded and resume beyond the first batch", () => {
  let reads = 0;
  const require = runtime({}, 25000);
  for (const mod of Object.values(require.c)) {
    Object.defineProperty(mod, "exports", { get() { reads++; return {}; } });
  }
  const bridge = loadBridge([require]);
  bridge.window.__hermesVmsg.status();
  reads = 0;
  // One periodic scan must not walk the entire cache.
  const scan = [...bridge.intervals.values()].at(-1);
  scan();
  assert.ok(reads <= 20000, `read ${reads} exports in one scan`);
  Object.assign(require.c, runtime(discordModules()).c);
  for (let i = 0; i < 4; i++) scan();
  assert.equal(bridge.window.__hermesVmsg.status().ready, true);
});

test("an unreadable export does not hide a later coherent runtime", () => {
  const poisoned = runtime();
  poisoned.c.bad = { loaded: true, exports: Object.defineProperty({}, "broken", {
    enumerable: true,
    get() { throw new Error("Uninitialized export"); },
  }) };
  const { window } = loadBridge([poisoned, runtime(discordModules())]);
  assert.equal(window.__hermesVmsg.status().ready, true);
});

for (const recovery of ["debug status", "status command", "send waiter"]) {
  test(`recovers an already captured secondary runtime through ${recovery}`, async () => {
    const runtimes = [runtime({}, 102, 9076)];
    const bridge = loadBridge(runtimes);
    assert.equal(bridge.window.__hermesVmsg.status().ready, false);
    runtimes.unshift(runtime(discordModules(), 9019, 13831));
    if (recovery === "debug status") assert.equal(bridge.window.__hermesVmsg.status().ready, true);
    else if (recovery === "status command") {
      bridge.command("status");
      assert.equal(bridge.messages.at(-1).type, "ready");
    } else assert.equal(await bridge.window.testWaitForInternals(), true);
    assert.equal(bridge.window.__hermesVmsg.status().totalModules, 9024);
  });
}

test("partial module sets from different runtimes never combine into readiness", () => {
  const values = discordModules();
  const first = runtime({ CloudUpload: values.CloudUpload, RestAPI: values.RestAPI });
  const second = runtime({ Constants: values.Constants, SnowflakeUtils: values.SnowflakeUtils, SelectedChannelStore: values.SelectedChannelStore });
  const { window } = loadBridge([first, second]);
  const status = window.__hermesVmsg.status();
  assert.equal(status.ready, false);
  assert.equal(Object.values(status.modules).filter(Boolean).length, 3);
});

for (const mainFirst of [true, false]) {
  test(`selects the coherent main runtime from four callbacks, mainFirst=${mainFirst}`, () => {
    const main = runtime(discordModules(), 9019, 13831);
    const secondary = runtime({}, 102, 9076);
    const emptyA = runtime({}, 0, 9074);
    const emptyB = runtime({}, 0, 9076);
    const runtimes = mainFirst ? [main, emptyA, emptyB, secondary] : [secondary, emptyA, emptyB, main];
    const { window } = loadBridge(runtimes);
    const status = window.__hermesVmsg.status();
    assert.equal(status.ready, true);
    assert.equal(status.totalModules, 9024);
    assert.equal(status.factoryCount, 13831);
    assert.ok(Object.values(status.modules).every(Boolean));
  });
}
