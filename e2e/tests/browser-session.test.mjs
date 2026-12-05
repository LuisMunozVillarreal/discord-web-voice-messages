import assert from "node:assert/strict";
import test from "node:test";

import { buildLaunchOptions } from "../lib/browser-session.mjs";

test("buildLaunchOptions preserves Chrome native keyring for copied authenticated profiles", () => {
  const options = buildLaunchOptions({
    config: { appDir: "/extension", profileDir: "/profile" },
    display: ":99",
    fakeAudioPath: "/audio.wav",
    env: { HOME: "/home/test" },
  });
  assert.deepEqual(options.ignoreDefaultArgs, [
    "--password-store=basic",
    "--use-mock-keychain",
    "--disable-extensions",
  ]);
  assert.equal(options.env.DISPLAY, ":99");
  assert.equal(options.env.DBUS_SESSION_BUS_ADDRESS, `unix:path=/run/user/${process.getuid()}/bus`);
  assert.equal(options.env.XDG_RUNTIME_DIR, `/run/user/${process.getuid()}`);
});
