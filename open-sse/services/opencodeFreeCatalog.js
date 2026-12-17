// Free models available to the signed-in official OpenCode CLI on SIROBO.
// Local CLI discovery is authoritative; catalog membership is not inference success.
import { execFile as execFileCallback } from "node:child_process";
import { promisify } from "node:util";

const execFile = promisify(execFileCallback);
const CLI_PATH = "/home/sirobo/.local/bin/opencode";
const TTL_MS = 15 * 60 * 1000;
const MAX_STALE_MS = 24 * 60 * 60 * 1000;
export const OPENCODE_FREE_MODEL_NAMES = Object.freeze({
  "iceman-free": "Iceman Free",
  "inkling-2-small-free": "Inkling 2 Small Free",
  "longcat-2.5-free": "LongCat 2.5 Free",
  "flint-40b-free": "Flint 40B Free",
  "minimax-m3.1-flash-free": "MiniMax M3.1 Flash Free",
  "deepseek-v4.1-flash-free": "DeepSeek V4.1 Flash Free",
  "nemotron-3.5-super-vl-free": "Nemotron 3.5 Super VL Free",
  "beam-free": "Beam Free",
  "mimo-v2.6-flash-free": "MiMo-V2.6-Flash Free",
  "glm-5.3-flash-free": "GLM-5.3-Flash Free",
  "nemotron-3.5-lightning-free": "Nemotron 3.5 Lightning Free",
  "big-pickle": "Big Pickle",
  "flint-v1.1-free": "Flint V1.1 Free",
  "hy4-flash-free": "HY4 Flash Free",
  "muse-ember-1.1-free": "Muse Ember 1.1 Free",
  "subq-savant-1.4-free": "SubQ Savant 1.4 Free",
  "tidepool-alpha-free": "Tidepool Alpha Free",
});
let snapshot = null;
let pending = null;

// Only IDs in the official OpenCode namespace are eligible. Unknown paid IDs
// and other providers are excluded, even when they happen to be listed locally.
export function isOpenCodeFreeModelId(id) {
  return typeof id === "string" && (id === "big-pickle" || /^[a-z0-9][a-z0-9._-]{0,118}-free$/.test(id));
}

export function parseLocalOpenCodeFreeModels(stdout) {
  const available = new Set(String(stdout || "").split(/\r?\n/)
    .map(line => /^opencode\/([^\s/]+)$/.exec(line.trim())?.[1])
    .filter(isOpenCodeFreeModelId));
  return [...available].map(id => ({
    id, name: OPENCODE_FREE_MODEL_NAMES[id] || id.split("-").map(word => word.charAt(0).toUpperCase() + word.slice(1)).join(" "),
    kind: "llm", isFree: true,
  }));
}

export async function getOpenCodeFreeCatalog({ execImpl = execFile, force = false, clock = Date.now } = {}) {
  if (!force && snapshot && clock() < snapshot.expiresAt) return { ...snapshot.value, stale: false };
  if (pending) return pending;
  pending = (async () => {
    try {
      const result = await execImpl(CLI_PATH, ["models"], {
        timeout: 15000, maxBuffer: 512 * 1024, windowsHide: true,
      });
      const models = parseLocalOpenCodeFreeModels(result.stdout);
      if (!models.length) throw new Error("OpenCode CLI did not report approved free models");
      const value = { models, fetchedAt: new Date(clock()).toISOString(), source: "opencode-local-cli" };
      snapshot = { value, fetchedMs: clock(), expiresAt: clock() + TTL_MS };
      return { ...value, stale: false };
    } catch (error) {
      if (snapshot && clock() - snapshot.fetchedMs <= MAX_STALE_MS) {
        return { ...snapshot.value, stale: true, warning: "Local OpenCode catalog temporarily unavailable." };
      }
      throw error;
    } finally {
      pending = null;
    }
  })();
  return pending;
}

export function resetOpenCodeCatalogForTests() {
  snapshot = null;
  pending = null;
}
