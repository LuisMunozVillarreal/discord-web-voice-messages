import fs from "node:fs";
import path from "node:path";

import { chromium } from "playwright-core";

import { buildChromeArgs } from "./config.mjs";
import { createFakeMicWav } from "./fake-audio.mjs";

export function findPlaywrightChromium() {
  const candidate = chromium.executablePath();
  return candidate && fs.existsSync(candidate) ? candidate : null;
}

export function buildLaunchOptions({ config, display, fakeAudioPath, env = process.env }) {
  const runtimeDir = env.XDG_RUNTIME_DIR || `/run/user/${process.getuid()}`;
  return {
    executablePath:
      env.CHROME_PATH || findPlaywrightChromium() || "/usr/bin/google-chrome-stable",
    headless: false,
    viewport: { width: 1440, height: 900 },
    args: buildChromeArgs({ appDir: config.appDir, fakeAudioPath }),
    ignoreDefaultArgs: [
      "--password-store=basic",
      "--use-mock-keychain",
      "--disable-extensions",
    ],
    env: {
      ...env,
      DISPLAY: display,
      XDG_RUNTIME_DIR: runtimeDir,
      DBUS_SESSION_BUS_ADDRESS:
        env.DBUS_SESSION_BUS_ADDRESS || `unix:path=${runtimeDir}/bus`,
    },
    acceptDownloads: false,
  };
}

export async function launchPersistentBrowser({ config, display }) {
  const supportDir = path.dirname(config.profileDir);
  const fakeAudioPath = path.join(supportDir, "fake-microphone.wav");
  await fs.promises.mkdir(config.profileDir, { recursive: true, mode: 0o700 });
  await fs.promises.writeFile(fakeAudioPath, createFakeMicWav(), { mode: 0o600 });

  return chromium.launchPersistentContext(
    config.profileDir,
    buildLaunchOptions({ config, display, fakeAudioPath }),
  );
}
