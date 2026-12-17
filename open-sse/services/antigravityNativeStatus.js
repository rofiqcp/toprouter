import { execFile as execFileCallback } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, rm } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import path from "node:path";

const execFile = promisify(execFileCallback);
const cli = () => path.join(homedir(), ".local", "bin", "agy");
let running = false;

export function parseAntigravityModels(output) {
  const seen = new Set();
  return String(output || "").split(/\r?\n/).flatMap(line => {
    const [id, ...rest] = line.trim().split("\t");
    if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(id) || !rest.length || seen.has(id)) return [];
    seen.add(id);
    return [{ id, name: rest.join(" ").trim().slice(0, 160) }];
  }).slice(0, 200);
}

export async function getAntigravityNativeStatus({ execImpl = execFile } = {}) {
  const scope = { source: "official-local-cli", scope: "active-local-session", gatewaySupported: false };
  try {
    const { stdout: version } = await execImpl(cli(), ["--version"], { timeout: 5000, maxBuffer: 16384 });
    const { stdout } = await execImpl(cli(), ["models"], { timeout: 15000, maxBuffer: 262144 });
    const models = parseAntigravityModels(stdout);
    return { ...scope, available: true, connected: models.length > 0, version: String(version).trim().slice(0, 40), models };
  } catch {
    return { ...scope, available: false, connected: false, models: [], message: "Local Antigravity CLI or model catalog unavailable. Check CLI login." };
  }
}

export async function probeAntigravityNative(model, { execImpl = execFile } = {}) {
  if (running) return { ok: false, classification: "BUSY", message: "A native test is already running." };
  running = true;
  let work;
  const start = Date.now();
  try {
    const catalog = await getAntigravityNativeStatus({ execImpl });
    if (!catalog.models.some(m => m.id === model)) return { ok: false, classification: "MODEL_NOT_LISTED", message: "Model is not available in the current official CLI catalog." };
    work = await mkdtemp(path.join(tmpdir(), "toprouter-ag-native-"));
    const { stdout } = await execImpl(cli(), ["--sandbox", "--mode", "plan", "--disable-slash-commands", "--model", model, "--print-timeout", "40s", "--print", "Respond exactly with TOPROUTER_NATIVE_OK. Do not use tools, read files, modify files, or run commands."], { cwd: work, timeout: 50000, maxBuffer: 262144 });
    const ok = String(stdout).trim() === "TOPROUTER_NATIVE_OK";
    return { ok, classification: ok ? "NATIVE_REPLY" : "UNEXPECTED_REPLY", latencyMs: Date.now() - start, model, source: "official-local-cli", scope: "active-local-session", message: ok ? "Official CLI returned the expected text." : "CLI did not return the expected text." };
  } catch (e) {
    return { ok: false, classification: e.killed || e.code === "ETIMEDOUT" ? "TIMEOUT" : "CLI_ERROR", latencyMs: Date.now() - start, model, source: "official-local-cli", message: "Official CLI test did not complete successfully. Check login, capacity or model availability." };
  } finally {
    if (work) await rm(work, { recursive: true, force: true }).catch(() => {});
    running = false;
  }
}
