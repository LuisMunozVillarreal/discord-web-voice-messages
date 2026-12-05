import { spawn } from "node:child_process";
import fs from "node:fs";

const FIRST_DISPLAY = 90;
const LAST_DISPLAY = 190;

function delay(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

async function waitForSocket(child, socketPath, stderrLines) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (fs.existsSync(socketPath)) return;
    if (child.exitCode !== null) {
      throw new Error(`Xvfb exited before creating its socket: ${stderrLines.join("").trim()}`);
    }
    await delay(50);
  }
  throw new Error(`Xvfb did not create ${socketPath} within 5 seconds`);
}

async function stopChild(child) {
  if (child.exitCode !== null) return;
  const exited = new Promise((resolve) => child.once("exit", () => resolve(true)));
  child.kill("SIGTERM");
  let timeout;
  const timedOut = new Promise((resolve) => {
    timeout = setTimeout(() => resolve(false), 2_000);
    timeout.unref();
  });
  const exitedCleanly = await Promise.race([exited, timedOut]);
  clearTimeout(timeout);
  if (!exitedCleanly && child.exitCode === null) {
    child.kill("SIGKILL");
    await exited;
  }
}

export async function startXvfb({ displayNumber } = {}) {
  const candidates = displayNumber
    ? [Number(displayNumber)]
    : Array.from(
        { length: LAST_DISPLAY - FIRST_DISPLAY + 1 },
        (_, offset) => FIRST_DISPLAY + ((process.pid + offset) % (LAST_DISPLAY - FIRST_DISPLAY + 1)),
      );

  for (const candidate of candidates) {
    const socketPath = `/tmp/.X11-unix/X${candidate}`;
    const lockPath = `/tmp/.X${candidate}-lock`;
    if (fs.existsSync(socketPath) || fs.existsSync(lockPath)) continue;

    const stderrLines = [];
    const child = spawn(
      "Xvfb",
      [`:${candidate}`, "-screen", "0", "1440x900x24", "-nolisten", "tcp", "-ac"],
      { stdio: ["ignore", "ignore", "pipe"] },
    );
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk) => {
      if (stderrLines.join("").length < 8_000) stderrLines.push(chunk);
    });

    try {
      await waitForSocket(child, socketPath, stderrLines);
      let stopped = false;
      return {
        display: `:${candidate}`,
        socketPath,
        async stop() {
          if (stopped) return;
          stopped = true;
          await stopChild(child);
        },
      };
    } catch (error) {
      await stopChild(child);
      if (displayNumber) throw error;
    }
  }

  throw new Error("Unable to allocate an Xvfb display between :90 and :190");
}
