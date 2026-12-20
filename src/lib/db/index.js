import { resultRows, withTransaction } from "./queryResults.js";
// Public API barrel — all DB functions
import { getDatabase } from "./driver.js";
import { encryptConnectionData } from "./credentialVault.js";
import { stringifyJson, parseJson } from "./helpers/jsonCol.js";
import { keyAccessFromColumns, keyAccessToColumns, validateKeyAccessInput } from "../../shared/utils/keyAccess.js";
import { validateKeyLimitInput } from "../../shared/utils/keyLimits.js";

// pg returns the unquoted limit columns in lowercase (see queryResults COLUMN_MAP).
function apiKeyLimitFromRow(r) {
  const type = r.limitType ?? r.limittype;
  const value = Number(r.limitValue ?? r.limitvalue);
  return type && value > 0 ? { type, value, reset: (r.limitReset ?? r.limitreset) || "never" } : null;
}

// Settings
export {
  getSettings, updateSettings, isCloudEnabled, getCloudUrl, exportSettings,
} from "./repos/settingsRepo.js";

// Provider connections
export {
  getProviderConnections, getProviderConnectionById,
  createProviderConnection, updateProviderConnection,
  deleteProviderConnection, deleteProviderConnectionsByProvider,
  reorderProviderConnections, cleanupProviderConnections,
} from "./repos/connectionsRepo.js";

// Provider nodes
export {
  getProviderNodes, getProviderNodeById,
  createProviderNode, updateProviderNode, deleteProviderNode,
} from "./repos/nodesRepo.js";

// Proxy pools
export {
  getProxyPools, getProxyPoolById,
  createProxyPool, updateProxyPool, deleteProxyPool,
} from "./repos/proxyPoolsRepo.js";

// API keys
export {
  getApiKeys, getApiKeyById, getApiKeyByKey, createApiKey, updateApiKey, rotateApiKey, deleteApiKey, validateApiKey,
  validateOAuthAccessToken, validateStaticApiKey, getApiKeyPeriodUsage,
} from "./repos/apiKeysRepo.js";

// OAuth clients (TopRouter as Device Authorization Server)
export {
  getOauthClients, getOauthClientById, createOauthClient, updateOauthClient, deleteOauthClient, touchOauthClient,
} from "./repos/oauthClientsRepo.js";

// Combos
export {
  getCombos, getComboById, getComboByName,
  createCombo, updateCombo, deleteCombo,
} from "./repos/combosRepo.js";

// Aliases (model + custom + mitm)
export {
  getModelAliases, setModelAlias, deleteModelAlias,
  getCustomModels, addCustomModel, deleteCustomModel,
  getMitmAlias, setMitmAliasAll,
} from "./repos/aliasRepo.js";

// Pricing
export {
  getPricing, getPricingForModel, updatePricing, resetPricing, resetAllPricing,
} from "./repos/pricingRepo.js";

// Disabled models
export {
  getDisabledModels, getDisabledByProvider, disableModels, enableModels,
} from "./repos/disabledModelsRepo.js";

// Persisted provider/model detection results
export {
  getModelTestState, getAllModelTestStates, setModelTestState, deleteModelTestState,
} from "./repos/modelTestStateRepo.js";

// Usage
export {
  statsEmitter, trackPendingRequest, getActiveRequests, getActiveProviders,
  handleForeignUsageUpdate,
  saveRequestUsage, getUsageHistory, getUsageStats, getChartData,
  appendRequestLog, getRecentLogs,
} from "./repos/usageRepo.js";

export { listenForUsageUpdates } from "./usageNotify.js";

// Request details
export {
  saveRequestDetail, getRequestDetails, getRequestDetailById, getRequestGroupAttempts, getDistinctProviders,
} from "./repos/requestDetailsRepo.js";

// Export/import full DB
export async function exportDb() {
  const db = await getDatabase();
  const { exportSettings } = await import("./repos/settingsRepo.js");

  const out = {
    settings: await exportSettings(),
    providerConnections: (await db.query("SELECT * FROM providerconnections").then(resultRows)).map((r) => ({ ...parseJson(r.data, {}), id: r.id, provider: r.provider, authType: r.authType, name: r.name, email: r.email, priority: r.priority, isActive: r.isActive === 1, createdAt: r.createdAt, updatedAt: r.updatedAt })),
    providerNodes: (await db.query("SELECT * FROM providernodes").then(resultRows)).map((r) => ({ ...parseJson(r.data, {}), id: r.id, type: r.type, name: r.name, createdAt: r.createdAt, updatedAt: r.updatedAt })),
    proxyPools: (await db.query("SELECT * FROM proxypools").then(resultRows)).map((r) => ({ ...parseJson(r.data, {}), id: r.id, isActive: r.isActive === 1, testStatus: r.testStatus, createdAt: r.createdAt, updatedAt: r.updatedAt })),
    apiKeys: (await db.query("SELECT * FROM apikeys").then(resultRows)).map((r) => ({ id: r.id, key: r.key, keyHash: r.keyHash, keyLast4: r.keyLast4, policy: parseJson(r.policy, r.policy), access: keyAccessFromColumns(r.accessRestricted, r.accessAllow), name: r.name, note: r.note || null, limit: apiKeyLimitFromRow(r), expiresAt: (r.expiresAt ?? r.expiresat) || null, machineId: r.machineId, isActive: r.isActive === 1 || r.isActive === true, createdAt: r.createdAt })),
    combos: (await db.query(`SELECT * FROM combos`).then(resultRows)).map((r) => ({ id: r.id, name: r.name, kind: r.kind, models: parseJson(r.models, []), tokenLimits: r.context_limit || r.output_limit ? { ...(r.context_limit ? {contextWindow: r.context_limit} : {}), ...(r.output_limit ? {maxOutput: r.output_limit} : {}) } : null, createdAt: r.createdAt, updatedAt: r.updatedAt })),
    modelAliases: {},
    customModels: [],
    mitmAlias: {},
    pricing: {},
    modelTestStates: {},
  };

  for (const r of await db.query(`SELECT key, value FROM kv WHERE scope = 'modelAliases'`).then(resultRows)) out.modelAliases[r.key] = parseJson(r.value);
  for (const r of await db.query(`SELECT key, value FROM kv WHERE scope = 'customModels'`).then(resultRows)) out.customModels.push(parseJson(r.value));
  for (const r of await db.query(`SELECT key, value FROM kv WHERE scope = 'mitmAlias'`).then(resultRows)) out.mitmAlias[r.key] = parseJson(r.value);
  for (const r of await db.query(`SELECT key, value FROM kv WHERE scope = 'pricing'`).then(resultRows)) out.pricing[r.key] = parseJson(r.value);
  for (const r of await db.query(`SELECT key, value FROM kv WHERE scope = 'modelTestState'`).then(resultRows)) out.modelTestStates[r.key] = parseJson(r.value);

  return out;
}

export async function importDb(payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new Error("Invalid database payload");
  }
  const db = await getDatabase();

  await withTransaction(db, async (tx) => {
    // Wipe all tables (keep _meta)
    await tx.query(`DELETE FROM settings`);
    await tx.query("DELETE FROM providerconnections");
    await tx.query("DELETE FROM providernodes");
    await tx.query("DELETE FROM proxypools");
    await tx.query("DELETE FROM apikeys");
    await tx.query(`DELETE FROM combos`);
    await tx.query(`DELETE FROM kv WHERE scope IN ('modelAliases', 'customModels', 'mitmAlias', 'pricing', 'modelTestState')`);

    // Settings
    if (payload.settings) {
      await tx.query("INSERT INTO settings(id, data) VALUES(1, $1) ON CONFLICT(id) DO UPDATE SET data = excluded.data", [stringifyJson(payload.settings)]);
    }

    for (const c of payload.providerConnections || []) {
      const { id, provider, authType, name, email, priority, isActive, createdAt, updatedAt, ...rest } = c;
      await tx.query(
        "INSERT INTO providerconnections(id, provider, authType, name, email, priority, isActive, data, createdAt, updatedAt) VALUES($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) ON CONFLICT (id) DO UPDATE SET provider = EXCLUDED.provider, authtype = EXCLUDED.authtype, name = EXCLUDED.name, email = EXCLUDED.email, priority = EXCLUDED.priority, isactive = EXCLUDED.isactive, data = EXCLUDED.data, createdat = EXCLUDED.createdat, updatedat = EXCLUDED.updatedat",
        [id, provider, authType || "oauth", name || null, email || null, priority || null, isActive === false ? 0 : 1, stringifyJson(encryptConnectionData(rest,id)), createdAt || new Date().toISOString(), updatedAt || new Date().toISOString()]
      );
    }
    for (const n of payload.providerNodes || []) {
      const { id, type, name, createdAt, updatedAt, ...rest } = n;
      await tx.query(
        "INSERT INTO providernodes(id, type, name, data, createdAt, updatedAt) VALUES($1, $2, $3, $4, $5, $6) ON CONFLICT (id) DO UPDATE SET type = EXCLUDED.type, name = EXCLUDED.name, data = EXCLUDED.data, createdat = EXCLUDED.createdat, updatedat = EXCLUDED.updatedat",
        [id, type || null, name || null, stringifyJson(rest), createdAt || new Date().toISOString(), updatedAt || new Date().toISOString()]
      );
    }
    for (const p of payload.proxyPools || []) {
      const { id, isActive, testStatus, createdAt, updatedAt, ...rest } = p;
      await tx.query(
        "INSERT INTO proxypools(id, isActive, testStatus, data, createdAt, updatedAt) VALUES($1, $2, $3, $4, $5, $6) ON CONFLICT (id) DO UPDATE SET isactive = EXCLUDED.isactive, teststatus = EXCLUDED.teststatus, data = EXCLUDED.data, createdat = EXCLUDED.createdat, updatedat = EXCLUDED.updatedat",
        [id, isActive === false ? 0 : 1, testStatus || "unknown", stringifyJson(rest), createdAt || new Date().toISOString(), updatedAt || new Date().toISOString()]
      );
    }
    for (const k of payload.apiKeys || []) {
      // A hashed key is recoverable only as a fingerprint, never as a raw secret.
      // Older exports contain the hash sentinel but no separate fingerprint.
      const sentinelHash = /^hash:([a-f0-9]{64})$/.exec(k.key || "")?.[1];
      const keyHash = k.keyHash || sentinelHash || null;
      if (sentinelHash && keyHash !== sentinelHash) throw new Error("Invalid API key fingerprint in backup");
      if (!k.key || (k.key.startsWith("hash:") && !sentinelHash)) throw new Error("Invalid API key in backup");
      const access = Object.hasOwn(k, "access") ? validateKeyAccessInput(k.access) : { ok: true, value: undefined };
      if (!access.ok) throw new Error(access.error);
      const accessCols = keyAccessToColumns(access.value);
      // Upstream note / limit / expiry; backups from older versions have none.
      const limits = validateKeyLimitInput({ limit: k.limit ?? null, expiresAt: k.expiresAt ?? null });
      if (!limits.ok) throw new Error(`apiKeys ${k.id}: ${limits.error}`);
      const limit = limits.value.limit;
      await tx.query(
        "INSERT INTO apikeys(id, key, keyHash, keyLast4, name, machineId, isActive, createdAt, policy, accessRestricted, accessAllow, note, limitType, limitValue, limitReset, expiresAt) VALUES($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16) ON CONFLICT (id) DO UPDATE SET key = EXCLUDED.key, keyhash = EXCLUDED.keyhash, keylast4 = EXCLUDED.keylast4, name = EXCLUDED.name, machineid = EXCLUDED.machineid, isactive = EXCLUDED.isactive, createdat = EXCLUDED.createdat, policy = EXCLUDED.policy, accessrestricted = EXCLUDED.accessrestricted, accessallow = EXCLUDED.accessallow, note = EXCLUDED.note, limittype = EXCLUDED.limittype, limitvalue = EXCLUDED.limitvalue, limitreset = EXCLUDED.limitreset, expiresat = EXCLUDED.expiresat",
        [k.id, k.key, keyHash, k.keyLast4 || null, k.name || null, k.machineId || null, k.isActive === false ? 0 : 1, k.createdAt || new Date().toISOString(), k.policy == null ? null : stringifyJson(k.policy), accessCols.accessRestricted, accessCols.accessAllow,
          typeof k.note === "string" && k.note.trim() ? k.note.trim() : null, limit?.type ?? null, limit?.value ?? null, limit?.reset ?? null, limits.value.expiresAt ?? null]
      );
    }
    for (const c of payload.combos || []) {
      await tx.query(
        "INSERT INTO combos(id, name, kind, models, context_limit, output_limit, createdAt, updatedAt) VALUES($1, $2, $3, $4, $5, $6, $7, $8) ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, kind = EXCLUDED.kind, models = EXCLUDED.models, context_limit = EXCLUDED.context_limit, output_limit = EXCLUDED.output_limit, createdat = EXCLUDED.createdat, updatedat = EXCLUDED.updatedat",
        [c.id, c.name, c.kind || null, stringifyJson(c.models || []), c.tokenLimits?.contextWindow ?? null, c.tokenLimits?.maxOutput ?? null, c.createdAt || new Date().toISOString(), c.updatedAt || new Date().toISOString()]
      );
    }
    for (const [a, m] of Object.entries(payload.modelAliases || {})) {
      await tx.query("INSERT INTO kv(scope, key, value) VALUES('modelAliases', $1, $2) ON CONFLICT (scope, key) DO UPDATE SET value = EXCLUDED.value", [a, stringifyJson(m)]);
    }
    for (const m of payload.customModels || []) {
      if (!m || typeof m !== "object") continue;
      const k = `${m.providerAlias}|${m.id}|${m.type || "llm"}`;
      await tx.query("INSERT INTO kv(scope, key, value) VALUES('customModels', $1, $2) ON CONFLICT (scope, key) DO UPDATE SET value = EXCLUDED.value", [k, stringifyJson(m)]);
    }
    for (const [tool, mappings] of Object.entries(payload.mitmAlias || {})) {
      await tx.query("INSERT INTO kv(scope, key, value) VALUES('mitmAlias', $1, $2) ON CONFLICT (scope, key) DO UPDATE SET value = EXCLUDED.value", [tool, stringifyJson(mappings || {})]);
    }
    for (const [provider, models] of Object.entries(payload.pricing || {})) {
      await tx.query("INSERT INTO kv(scope, key, value) VALUES('pricing', $1, $2) ON CONFLICT (scope, key) DO UPDATE SET value = EXCLUDED.value", [provider, stringifyJson(models || {})]);
    }
    for (const [providerAlias, state] of Object.entries(payload.modelTestStates || {})) {
      await tx.query(
        "INSERT INTO kv(scope, key, value) VALUES('modelTestState', $1, $2) ON CONFLICT (scope, key) DO UPDATE SET value = EXCLUDED.value",
        [providerAlias, stringifyJson(state || { order: [], results: {} })],
      );
    }
  });

  return await exportDb();
}

// Eager init helper (optional)
export async function initDb() {
  await getDatabase();
}