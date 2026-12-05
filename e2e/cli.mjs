#!/usr/bin/env node
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

import { ArtifactRecorder } from "./lib/artifacts.mjs";
import { launchPersistentBrowser } from "./lib/browser-session.mjs";
import { resolveConfig } from "./lib/config.mjs";
import { PlaywrightDiscordDriver } from "./lib/playwright-driver.mjs";
import { runDiscardScenario, runVoiceMessageScenario } from "./lib/scenario.mjs";
import { startVnc } from "./lib/vnc.mjs";
import { startXvfb } from "./lib/xvfb.mjs";

const appDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function usage() {
  console.log(`Usage: node e2e/cli.mjs <mode>

  login  one-time interactive Discord login into the persistent test profile
  e2e    autonomous fake-microphone record/send/native-waveform verification
  discard autonomous record/delete verification (must not POST a message)
  probe  launch the persistent browser and dump extension-loading state, then exit

All live modes require DISCORD_VMSG_E2E_LIVE=1 and an explicit
DISCORD_VMSG_E2E_THREAD_URL for a dedicated thread you control.`);
}

async function waitForAuthentication(page, threadUrl) {
  const deadline = Date.now() + 15 * 60_000;
  while (Date.now() < deadline) {
    if (!page.url().includes("/login")) {
      await page.goto(threadUrl, { waitUntil: "domcontentloaded", timeout: 45_000 });
      if ((await page.locator('[role="textbox"][contenteditable="true"]').count()) > 0) return;
    }
    await page.waitForTimeout(1_000);
  }
  throw new Error("one-time Discord login was not completed within 15 minutes");
}

async function main() {
  const mode = process.argv[2];
  if (mode === "--help" || mode === "-h" || !mode) {
    usage();
    return;
  }

  const config = resolveConfig({ mode, appDir, homeDir: os.homedir() });
  const { artifactsRoot } = config;
  await fs.mkdir(artifactsRoot, { recursive: true, mode: 0o700 });
  const recorder = await ArtifactRecorder.create(artifactsRoot, mode);

  let xvfb = null;
  let vnc = null;
  let context = null;
  try {
    // Login can use an already-visible VM desktop by setting DISPLAY. Otherwise
    // both modes own an isolated Xvfb display; login exposes it via localhost VNC.
    const display = mode === "login" && process.env.DISPLAY
      ? process.env.DISPLAY
      : (xvfb = await startXvfb()).display;
    context = await launchPersistentBrowser({ config, display });
    const page = context.pages()[0] || await context.newPage();
    const driver = new PlaywrightDiscordDriver({ page, recorder, threadUrl: config.threadUrl });
    driver.bindDiagnostics();

    if (mode === "login") {
      await page.goto(config.threadUrl, { waitUntil: "domcontentloaded", timeout: 45_000 });
      if (xvfb) {
        vnc = await startVnc({ display });
        console.log(`One-time login browser ready on localhost VNC port ${vnc.port}.`);
        console.log(`Connect securely (for example via SSH tunnel), log into Discord, and leave the browser open.`);
      } else {
        console.log(`One-time login browser opened on DISPLAY=${display}. Log into Discord there.`);
      }
      await waitForAuthentication(page, config.threadUrl);
      await recorder.writeReport({ ok: true, mode, authenticated: true, threadUrl: config.threadUrl });
      console.log(`Discord test profile authenticated. Artifacts: ${recorder.runDir}`);
      return;
    }

    if (mode === "probe") {
      await page.goto("about:blank");
      const session = await context.newCDPSession(page);
      const { targetInfos } = await session.send("Target.getTargets");
      const extensionTargets = targetInfos
        .filter((target) => /^chrome-extension:\/\//.test(target.url))
        .map((target) => ({ type: target.type, url: target.url }));
      const chromeRuntime = await page.evaluate(
        () => typeof chrome?.runtime?.id === "string",
      );
      console.log(JSON.stringify({ extensionTargets, chromeRuntime }, null, 2));
      return;
    }

    const result = mode === "discard"
      ? await runDiscardScenario({ driver, threadUrl: config.threadUrl })
      : await runVoiceMessageScenario({ driver, threadUrl: config.threadUrl });
    await recorder.writeReport({ ok: true, mode, ...result });
    console.log(`Autonomous Discord voice-message ${mode} passed. Artifacts: ${recorder.runDir}`);
  } catch (error) {
    await recorder.event("harness-error", { message: error.message, stack: error.stack });
    await recorder.writeReport({ ok: false, mode, error: { message: error.message } });
    console.error(`E2E failed: ${error.message}`);
    console.error(`Artifacts: ${recorder.runDir}`);
    process.exitCode = 1;
  } finally {
    await context?.close().catch(() => {});
    await vnc?.stop().catch(() => {});
    await xvfb?.stop().catch(() => {});
  }
}

await main();
