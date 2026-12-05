import fs from "node:fs/promises";
import path from "node:path";

export function sanitizeDiagnostic(value) {
  return String(value)
    .replace(/(authorization\s*:\s*(?:bearer\s+)?)[^\s,;]+/gi, "$1[REDACTED]")
    .replace(/\b(token|cookie|password)\s*[:=]\s*[^\s,;]+/gi, "$1=[REDACTED]")
    .replace(/\b[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, "[REDACTED]");
}

function sanitizeValue(value) {
  if (typeof value === "string") return sanitizeDiagnostic(value);
  if (Array.isArray(value)) return value.map(sanitizeValue);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, nestedValue]) => [key, sanitizeValue(nestedValue)]),
    );
  }
  return value;
}

export class ArtifactRecorder {
  #eventQueue = Promise.resolve();

  constructor(runDir) {
    this.runDir = runDir;
    this.eventsPath = path.join(runDir, "browser-events.jsonl");
  }

  static async create(rootDir, mode) {
    const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
    const runDir = path.join(path.resolve(rootDir), `${timestamp}-${process.pid}-${mode}`);
    await fs.mkdir(runDir, { recursive: true, mode: 0o700 });
    await fs.writeFile(path.join(runDir, "browser-events.jsonl"), "", { mode: 0o600 });
    return new ArtifactRecorder(runDir);
  }

  artifactPath(filename) {
    return path.join(this.runDir, path.basename(filename));
  }

  event(type, detail) {
    const record = JSON.stringify({
      at: new Date().toISOString(),
      type: sanitizeDiagnostic(type),
      detail: sanitizeValue(detail),
    });
    this.#eventQueue = this.#eventQueue.then(() => fs.appendFile(this.eventsPath, `${record}\n`));
    return this.#eventQueue;
  }

  async writeReport(report) {
    await this.#eventQueue;
    await fs.writeFile(
      this.artifactPath("report.json"),
      `${JSON.stringify(sanitizeValue(report), null, 2)}\n`,
      { mode: 0o600 },
    );
  }
}
