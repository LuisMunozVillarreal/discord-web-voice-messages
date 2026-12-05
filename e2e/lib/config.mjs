import fs from "node:fs";
import path from "node:path";

export function validateThreadUrl(value) {
  if (typeof value !== "string" || !/^https:\/\/discord\.com\/channels\/[1-9]\d{16,19}\/[1-9]\d{16,19}$/.test(value) || value !== value.trim()) {
    throw new Error("DISCORD_VMSG_E2E_THREAD_URL must be an exact HTTPS Discord guild/channel URL");
  }
  return value;
}

export function buildChromeArgs({ appDir, fakeAudioPath }) {
  const extensionDir = path.resolve(appDir, "dist");
  return [
    `--disable-extensions-except=${extensionDir}`,
    `--load-extension=${extensionDir}`,
    "--enable-unsafe-extension-debugging",
    "--use-fake-ui-for-media-stream",
    "--use-fake-device-for-media-stream",
    `--use-file-for-fake-audio-capture=${fakeAudioPath}`,
    "--autoplay-policy=no-user-gesture-required",
    "--no-first-run",
    "--no-default-browser-check",
    "--window-size=1440,900",
  ];
}

function findRepositoryRoot(startDir) {
  let current = path.resolve(startDir);
  while (true) {
    if (fs.existsSync(path.join(current, ".git"))) return current;
    const parent = path.dirname(current);
    if (parent === current) return path.resolve(startDir);
    current = parent;
  }
}

// Resolve existing symlink ancestors even if the final directory is new.
function physicalPath(candidate) {
  if (fs.existsSync(candidate)) return fs.realpathSync(candidate);
  return path.join(physicalPath(path.dirname(candidate)), path.basename(candidate));
}

function isInside(parent, candidate) {
  const relative = path.relative(physicalPath(parent), physicalPath(candidate));
  return relative === "" || (relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}

export function resolveConfig({ mode, appDir, env = process.env, homeDir }) {
  if (!new Set(["login", "e2e", "discard", "probe"]).has(mode)) {
    throw new Error("mode must be login, e2e, discard, or probe");
  }
  if (env.DISCORD_VMSG_E2E_LIVE !== "1") {
    throw new Error("Live harness disabled; set DISCORD_VMSG_E2E_LIVE=1 and DISCORD_VMSG_E2E_THREAD_URL");
  }
  const threadUrl = validateThreadUrl(env.DISCORD_VMSG_E2E_THREAD_URL);
  const resolvedAppDir = path.resolve(appDir);
  const profileDir = path.resolve(
    env.DISCORD_VMSG_E2E_PROFILE ||
      path.join(homeDir, ".cache", "discord-vmsg-e2e", "profile"),
  );
  const repositoryRoot = findRepositoryRoot(resolvedAppDir);
  if (isInside(repositoryRoot, profileDir)) {
    throw new Error("DISCORD_VMSG_E2E_PROFILE must be outside the repository");
  }

  const artifactsRoot = path.resolve(env.DISCORD_VMSG_E2E_ARTIFACTS || path.join(path.dirname(profileDir), "artifacts"));
  if (isInside(repositoryRoot, artifactsRoot)) {
    throw new Error("DISCORD_VMSG_E2E_ARTIFACTS must be outside the repository");
  }

  return {
    artifactsRoot,
    mode,
    appDir: resolvedAppDir,
    repositoryRoot,
    threadUrl,
    profileDir,
  };
}
