import { firstRow, withTransaction } from "../queryResults.js";
import { getDatabase } from "../driver.js";
import { parseJson, stringifyJson } from "../helpers/jsonCol.js";

const DEFAULT_MITM_ROUTER_BASE = "http://localhost:20128";
const DEFAULT_HEADROOM_URL = process.env.HEADROOM_URL || "http://localhost:8787";

const DEFAULT_SETTINGS = {
  cloudEnabled: false,
  tunnelEnabled: false,
  tunnelUrl: "",
  tunnelProvider: "cloudflare",
  tailscaleEnabled: false,
  tailscaleUrl: "",
  stickyRoundRobinLimit: 3,
  providerStrategies: {},
  providerOverrides: {},
  quotaVisibility: {},
  comboStrategy: "fallback",
  comboStickyRoundRobinLimit: 1,
  comboStrategies: {},
  comboModelCooldownPolicy: { enabled: false, durationSeconds: 30, threshold: 2 },
  capacityAdapter: {
    vision: { enabled: true, roundRobin: false, models: [] },
    pdf: { enabled: false, roundRobin: false, models: [] },
    audioInput: { enabled: true, roundRobin: false, models: [] },
    videoInput: { enabled: false, roundRobin: false, models: [] },
  },
  // Provider-specific cooldown override (ms). Default 3 min.
  providerCooldownMs: {},
  requireLogin: true,
  requireApiKey: true,
  tunnelDashboardAccess: true,
  authMode: "password",
  ssoType: "oidc",
  oidcIssuerUrl: "",
  oidcClientId: "",
  oidcClientSecret: "",
  oidcScopes: "openid profile email",
  oidcLoginLabel: "Sign in with OIDC",
  samlEntryPoint: "",
  samlIssuer: "urn:toprouter:sp",
  samlCert: "",
  samlLoginLabel: "Sign in with SAML SSO",
  samlAttributeEmail: "email",
  samlAttributeName: "name",
  enableObservability: false,
  observabilityMaxRecords: 1000,
  observabilityBatchSize: 20,
  observabilityFlushIntervalMs: 5000,
  observabilityMaxJsonSize: 64,
  outboundProxyEnabled: false,
  outboundProxyUrl: "",
  outboundNoProxy: "",
  mitmRouterBaseUrl: DEFAULT_MITM_ROUTER_BASE,
  dnsToolEnabled: {},
  rtkEnabled: true,
  headroomEnabled: false,
  headroomUrl: DEFAULT_HEADROOM_URL,
  headroomCompressUserMessages: false,
  headroomTimeoutMs: 3000,
  cavemanEnabled: false,
  cavemanLevel: "full",
  ponytailEnabled: false,
  ponytailLevel: "full",
  customPromptEnabled: false,
  customPrompt: "",
  customPromptConfig: null,
  // REA allow: replace built-in security-policy paragraphs with REA guidance.
  reaAllowEnabled: false,
  pxpipeEnabled: false,
  pxpipeAutoInstall: true,
  pxpipeMinChars: 25000,
  pxpipeTimeoutMs: 15000,
};

async function readRaw() {
  const db = await getDatabase();
  const row = await db.query(`SELECT data FROM settings WHERE id = 1`).then(firstRow);
  return row ? parseJson(row.data, {}) : {};
}

// Merge raw settings with defaults; backward-compat for missing keys
export function mergeWithDefaults(raw) {
  const merged = { ...DEFAULT_SETTINGS, ...(raw || {}) };
  for (const [key, defVal] of Object.entries(DEFAULT_SETTINGS)) {
    if (merged[key] === undefined) {
      if (
        key === "outboundProxyEnabled" &&
        typeof merged.outboundProxyUrl === "string" &&
        merged.outboundProxyUrl.trim()
      ) {
        merged[key] = true;
      } else {
        merged[key] = defVal;
      }
    }
  }
  const config = merged.customPromptConfig;
  if (!Array.isArray(config?.presets)) merged.customPromptConfig = legacyPromptConfig(merged.customPrompt);
  else merged.customPrompt = config.presets.find(p => p?.name === config.active)?.system ?? "";
  return merged;
}

function legacyPromptConfig(system) {
  if (typeof system !== "string" || !system) return { active: "", presets: [] };
  return { active: "Default", presets: [{ name: "Default", system, pairs: [] }] };
}

export async function getSettings() {
  const raw = await readRaw();
  return mergeWithDefaults(raw);
}

// Atomic read-merge-write inside transaction (prevents losing concurrent updates)
export async function updateSettings(updates) {
  const db = await getDatabase();
  let next;
  await withTransaction(db, async (tx) => {
    await tx.query("SELECT pg_advisory_xact_lock(hashtext($1)) AS locked",["toprouter:settings-write"]).then(firstRow);
    const row = await tx.query(`SELECT data FROM settings WHERE id = 1`).then(firstRow);
    const current = row ? parseJson(row.data, {}) : {};
    next = { ...current, ...updates };
    if (typeof updates.customPrompt === "string" && !updates.customPromptConfig) {
      const config = current.customPromptConfig;
      const active = config?.presets?.find(p => p.name === config.active);
      if (active) active.system = updates.customPrompt;
      else next.customPromptConfig = legacyPromptConfig(updates.customPrompt);
    }
    if (next.customPromptConfig) delete next.customPrompt;
    await tx.query(
      "INSERT INTO settings(id, data) VALUES(1, $1) ON CONFLICT(id) DO UPDATE SET data = excluded.data",
      [stringifyJson(next)],
    );
  });
  return mergeWithDefaults(next);
}

export async function isCloudEnabled() {
  const settings = await getSettings();
  return settings.cloudEnabled === true;
}

export async function getCloudUrl() {
  const settings = await getSettings();
  return (
    settings.cloudUrl ||
    process.env.CLOUD_URL ||
    process.env.NEXT_PUBLIC_CLOUD_URL ||
    ""
  );
}

export async function exportSettings() {
  return await readRaw();
}

export async function updateProviderHeaders(provider, headers) {
  const db = await getDatabase();
  await withTransaction(db, async tx => {
    await tx.query("SELECT pg_advisory_xact_lock(hashtext($1)) AS locked",["toprouter:settings-write"]).then(firstRow);
    const row = await tx.query("SELECT data FROM settings WHERE id = 1").then(firstRow);
    const current = row ? parseJson(row.data, {}) : {};
    const overrides = {...current.providerOverrides};
    if (Object.keys(headers).length) overrides[provider] = {headers};
    else delete overrides[provider];
    await tx.query("INSERT INTO settings(id, data) VALUES(1, $1) ON CONFLICT(id) DO UPDATE SET data = excluded.data",[stringifyJson({...current,providerOverrides:overrides})]);
  });
}
