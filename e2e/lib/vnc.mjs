import { spawn } from "node:child_process";
import net from "node:net";

function delay(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function reserveEphemeralPort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      server.close((error) => {
        if (error) reject(error);
        else resolve(address.port);
      });
    });
  });
}

function probePort(port) {
  return new Promise((resolve) => {
    const socket = net.createConnection({ host: "127.0.0.1", port });
    socket.setTimeout(100);
    socket.once("connect", () => {
      socket.destroy();
      resolve(true);
    });
    const unavailable = () => {
      socket.destroy();
      resolve(false);
    };
    socket.once("error", unavailable);
    socket.once("timeout", unavailable);
  });
}

async function stopChild(child) {
  if (child.exitCode !== null) return;
  const exited = new Promise((resolve) => child.once("exit", resolve));
  child.kill("SIGTERM");
  const timer = setTimeout(() => child.kill("SIGKILL"), 2_000);
  timer.unref();
  await exited;
  clearTimeout(timer);
}

export async function startVnc({ display }) {
  const port = await reserveEphemeralPort();
  const diagnostics = [];
  let startupError = null;
  const child = spawn(
    "x11vnc",
    [
      "-display",
      display,
      "-localhost",
      "-rfbport",
      String(port),
      "-forever",
      "-shared",
      "-nopw",
      "-quiet",
      "-noxdamage",
    ],
    { stdio: ["ignore", "ignore", "pipe"] },
  );
  child.once("error", (error) => {
    startupError = error;
  });
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (chunk) => {
    if (diagnostics.join("").length < 8_000) diagnostics.push(chunk);
  });

  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (await probePort(port)) {
      let stopped = false;
      return {
        port,
        async stop() {
          if (stopped) return;
          stopped = true;
          await stopChild(child);
        },
      };
    }
    if (startupError || child.exitCode !== null) {
      throw new Error(
        `x11vnc failed to start: ${startupError?.message || diagnostics.join("").trim()}`,
      );
    }
    await delay(50);
  }

  await stopChild(child);
  throw new Error(`x11vnc did not listen on 127.0.0.1:${port} within 5 seconds`);
}
