import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { threadUrl, liveEnv } from "./fixture.mjs";
import { buildChromeArgs, resolveConfig } from "../lib/config.mjs";

const appDir = path.resolve(import.meta.dirname, "../..");

test("resolveConfig pins Discord navigation and keeps the default persistent profile outside the repository", () => {
  const config = resolveConfig({ mode: "e2e", appDir, env: liveEnv, homeDir: os.homedir() });

  assert.equal(config.threadUrl, threadUrl);
  assert.equal(path.relative(appDir, config.profileDir).startsWith(".."), true);
});

test("resolveConfig rejects persistent profiles inside the repository", () => {
  assert.throws(
    () =>
      resolveConfig({
        mode: "login",
        appDir,
        env: { ...liveEnv, DISCORD_VMSG_E2E_PROFILE: path.join(appDir, "unsafe-profile") },
        homeDir: os.homedir(),
      }),
    /must be outside the repository/,
  );
});

test("resolveConfig accepts discard and rejects unknown modes before launching a browser", () => {
  assert.equal(resolveConfig({ mode: "discard", appDir, env: liveEnv, homeDir: os.homedir() }).mode, "discard");
  assert.throws(
    () => resolveConfig({ mode: "wat", appDir, env: liveEnv, homeDir: os.homedir() }),
    /mode must be login, e2e, discard, or probe/,
  );
});

test("buildChromeArgs loads only the unpacked extension and deterministic fake microphone", () => {
  const fakeAudioPath = "/tmp/fake mic.wav";
  const args = buildChromeArgs({ appDir, fakeAudioPath });

  assert.ok(args.includes(`--disable-extensions-except=${path.join(appDir, "dist")}`));
  assert.ok(args.includes(`--load-extension=${path.join(appDir, "dist")}`));
  assert.ok(args.includes("--enable-unsafe-extension-debugging"));
  assert.ok(args.includes("--use-fake-ui-for-media-stream"));
  assert.ok(args.includes("--use-fake-device-for-media-stream"));
  assert.ok(args.includes(`--use-file-for-fake-audio-capture=${fakeAudioPath}`));
});

for (const mode of ["login", "probe", "e2e", "discard"]) {
  test(`${mode} requires opt-in plus an explicit canonical Discord thread`, () => {
    const resolve = (env) => resolveConfig({ mode, env, appDir, homeDir: os.homedir() });
    for (const env of [{}, { DISCORD_VMSG_E2E_THREAD_URL: threadUrl }, { DISCORD_VMSG_E2E_LIVE: "1" }]) {
      assert.throws(() => resolve(env), /DISCORD_VMSG_E2E_/);
    }
    for (const bad of [threadUrl.replace("discord.com", "discord.com.invalid"), threadUrl.replace("https:", "http:"),
      threadUrl.replace("discord.com", "user@discord.com"), `${threadUrl}?extra`, `${threadUrl}/extra`,
      "https://discord.com/channels/@me/1", `${threadUrl}#fragment`]) {
      assert.throws(() => resolve({ ...liveEnv, DISCORD_VMSG_E2E_THREAD_URL: bad }), /THREAD_URL/);
    }
  });
}

test("resolveConfig rejects run artifacts inside the repository", () => {
  assert.throws(() => resolveConfig({ mode: "e2e", appDir, homeDir: os.homedir(),
    env: { ...liveEnv, DISCORD_VMSG_E2E_ARTIFACTS: path.join(appDir, "..private") } }),
    /ARTIFACTS must be outside/);
});
