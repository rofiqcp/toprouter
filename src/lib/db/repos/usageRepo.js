import { firstRow, resultRows, withTransaction } from "../queryResults.js";
import { stripNullBytes } from "../helpers/nullBytes.js";
import { trackAdmissionUsage } from "../../auth/admissionContext.js";
import { recordAdmissionUsage } from "./admissionRepo.js";
import { EventEmitter } from "events";
import { usageKeyIdentity, maskUsageKey } from "../helpers/usageIdentity.js";
import { getDatabase } from "../driver.js";
import { parseJson, stringifyJson } from "../helpers/jsonCol.js";
import { getMeta, setMeta } from "../helpers/metaStore.js";
import { queueUsageNotification } from "../usageNotify.js";

// Generative streams may legitimately run for multiple minutes: the pending
// entry expires only after this long WITHOUT activity (handle.touch() refreshes it).
const PENDING_IDLE_TIMEOUT_MS = 15 * 60 * 1000;
const ERROR_HIGHLIGHT_MS = 10 * 1000;
const RING_CAP = 50;
const CONN_CACHE_TTL_MS = 30 * 1000;
const PERIOD_MS = { "24h": 86400000, "7d": 604800000, "30d": 2592000000, "60d": 5184000000 };

// Cleanup intervals untuk memory leak prevention
const CLEANUP_INTERVAL_MS = 5 * 60 * 1000; // 5 minutes
const MAX_PENDING_REQUESTS_PER_ACCOUNT = 100;

const maskApiKey = maskUsageKey;

// In-memory state shared across Next.js modules
if (!global._pendingRequests) global._pendingRequests = { byModel: {}, byAccount: {} };
if (!global._lastErrorProvider) global._lastErrorProvider = { provider: "", ts: 0 };
if (!global._statsEmitter) {
  global._statsEmitter = new EventEmitter();
  global._statsEmitter.setMaxListeners(50);
}
if (!global._pendingGroups) global._pendingGroups = new Map();
if (!global._recentRing) global._recentRing = { items: [], initialized: false };
if (!global._connectionMapCache) global._connectionMapCache = { map: {}, ts: 0 };
if (!global._statsEmitTimers) global._statsEmitTimers = { pending: null, update: null };

const pendingRequests = global._pendingRequests;
const lastErrorProvider = global._lastErrorProvider;
const pendingGroups = global._pendingGroups;
const recentRing = global._recentRing;
const connCache = global._connectionMapCache;
const statsEmitTimers = global._statsEmitTimers;

export const statsEmitter = global._statsEmitter;

// Periodic cleanup untuk pendingRequests. Pending groups retire themselves via
// their own idle timers (PENDING_IDLE_TIMEOUT_MS); this only trims orphaned counters.
const pendingCleanupInterval = setInterval(() => {
  // Cleanup orphaned pendingRequests entries (byModel size > reasonable)
  const byModelKeys = Object.keys(pendingRequests.byModel);
  if (byModelKeys.length > 100) {
    for (const key of byModelKeys) {
      if (pendingRequests.byModel[key] === 0) {
        delete pendingRequests.byModel[key];
      }
    }
  }
  
  // Cleanup orphaned byAccount entries
  for (const [connId, models] of Object.entries(pendingRequests.byAccount)) {
    const modelKeys = Object.keys(models);
    if (modelKeys.length === 0) {
      delete pendingRequests.byAccount[connId];
    } else if (modelKeys.length > MAX_PENDING_REQUESTS_PER_ACCOUNT) {
      let count = 0;
      for (const modelKey of modelKeys) {
        if (models[modelKey] === 0) {
          delete models[modelKey];
          count++;
        }
      }
    }
  }
  
  // Cleanup stale statsEmitTimers if they are null
  if (statsEmitTimers.pending && typeof statsEmitTimers.pending === 'object') {
    statsEmitTimers.pending = null;
  }
  if (statsEmitTimers.update && typeof statsEmitTimers.update === 'object') {
    statsEmitTimers.update = null;
  }
}, CLEANUP_INTERVAL_MS);
if (pendingCleanupInterval.unref) pendingCleanupInterval.unref();

/** A usage row was written by another process: reload the recent list and tell stream clients. */
export function handleForeignUsageUpdate() {
  recentRing.initialized = false;
  scheduleStatsEvent("update", 100);
}

function scheduleStatsEvent(event, delayMs = 150) {
  const key = event === "update" ? "update" : "pending";
  if (statsEmitTimers[key]) return;
  statsEmitTimers[key] = setTimeout(() => {
    statsEmitTimers[key] = null;
    statsEmitter.emit(event);
  }, delayMs);
  statsEmitTimers[key]?.unref?.();
}

function getLocalDateKey(timestamp) {
  const d = timestamp ? new Date(timestamp) : new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function getCachedTokens(tokens = {}) {
  const value = Number(tokens.cached_tokens ?? tokens.cache_read_input_tokens
    ?? tokens.prompt_tokens_details?.cached_tokens ?? tokens.input_tokens_details?.cached_tokens ?? 0);
  return Number.isFinite(value) ? Math.max(0, value) : 0;
}

function addToCounter(target, key, values) {
  if (!target[key]) target[key] = { requests: 0, promptTokens: 0, cachedTokens: 0, completionTokens: 0, cost: 0 };
  target[key].requests += values.requests ?? 1;
  target[key].promptTokens += values.promptTokens || 0;
  target[key].cachedTokens = (target[key].cachedTokens || 0) + (values.cachedTokens || 0);
  target[key].completionTokens += values.completionTokens || 0;
  target[key].cost += values.cost || 0;
  if (values.meta) Object.assign(target[key], values.meta);
}

function aggregateEntryToDay(day, entry) {
  const promptTokens = entry.tokens?.prompt_tokens || entry.tokens?.input_tokens || 0;
  const completionTokens = entry.tokens?.completion_tokens || entry.tokens?.output_tokens || 0;
  const cost = entry.cost || 0;
  const cachedTokens = getCachedTokens(entry.tokens);
  const vals = { promptTokens, cachedTokens, completionTokens, cost };

  day.requests = (day.requests || 0) + 1;
  day.promptTokens = (day.promptTokens || 0) + promptTokens;
  day.cachedTokens = (day.cachedTokens || 0) + cachedTokens;
  day.completionTokens = (day.completionTokens || 0) + completionTokens;
  day.cost = (day.cost || 0) + cost;

  day.byProvider ||= {};
  day.byModel ||= {};
  day.byAccount ||= {};
  day.byApiKey ||= {};
  day.byEndpoint ||= {};

  if (entry.provider) addToCounter(day.byProvider, entry.provider, vals);

  const modelKey = entry.provider ? `${entry.model}|${entry.provider}` : entry.model;
  addToCounter(day.byModel, modelKey, { ...vals, meta: { rawModel: entry.model, provider: entry.provider } });

  if (entry.connectionId) {
    addToCounter(day.byAccount, entry.connectionId, { ...vals, meta: { rawModel: entry.model, provider: entry.provider } });
  }

  const apiKeyVal = usageKeyIdentity(entry.apiKey) || "local-no-key";
  const akModelKey = `${apiKeyVal}|${entry.model}|${entry.provider || "unknown"}`;
  addToCounter(day.byApiKey, akModelKey, { ...vals, meta: { rawModel: entry.model, provider: entry.provider, apiKey: usageKeyIdentity(entry.apiKey) } });

  const endpoint = entry.endpoint || "Unknown";
  const epKey = `${endpoint}|${entry.model}|${entry.provider || "unknown"}`;
  addToCounter(day.byEndpoint, epKey, { ...vals, meta: { endpoint, rawModel: entry.model, provider: entry.provider } });
}

function pushToRing(entry) {
  recentRing.items.push(entry);
  if (recentRing.items.length > RING_CAP) {
    recentRing.items = recentRing.items.slice(-RING_CAP);
  }
}

async function getConnectionMapCached() {
  if (Date.now() - connCache.ts < CONN_CACHE_TTL_MS) return connCache.map;
  try {
    const { getProviderConnections } = await import("./connectionsRepo.js");
    const all = await getProviderConnections();
    const map = {};
    for (const c of all) map[c.id] = c.name || c.email || c.id;
    connCache.map = map;
    connCache.ts = Date.now();
  } catch {}
  return connCache.map;
}

async function ensureRingInitialized() {
  if (recentRing.initialized) return;
  recentRing.initialized = true;
  try {
    const db = await getDatabase();
    const rows = await db.query("SELECT timestamp, provider, model, connectionId, apiKey, endpoint, cost, status, tokens FROM usagehistory ORDER BY id DESC LIMIT $1", [RING_CAP]).then(resultRows);
    recentRing.items = rows.reverse().map((r) => ({
      timestamp: r.timestamp, provider: r.provider, model: r.model, connectionId: r.connectionId,
      apiKey: usageKeyIdentity(r.apiKey), endpoint: r.endpoint, cost: r.cost, status: r.status,
      tokens: parseJson(r.tokens, {}),
    }));
  } catch {}
}

async function calculateCost(provider, model, tokens) {
  if (!tokens || !provider || !model) return null;
  try {
    const { getPricingForModel } = await import("./pricingRepo.js");
    const pricing = await getPricingForModel(provider, model);
    if (!pricing || !Number.isFinite(pricing.input) || !Number.isFinite(pricing.output)) return null;

    const { calculateCostFromTokens } = await import("open-sse/providers/pricing.js");
    const cost = calculateCostFromTokens(tokens, pricing);

    return Number.isFinite(cost) && cost >= 0 ? cost : null;
  } catch (e) {
    console.error("Error calculating cost:", e);
    return null;
  }
}

// Adjust exactly one in-flight request, preserving other concurrent requests.
function changePendingCount(modelKey, connectionId, delta) {
  const nextModel = Math.max(0, (pendingRequests.byModel[modelKey] || 0) + delta);
  if (nextModel) pendingRequests.byModel[modelKey] = nextModel;
  else delete pendingRequests.byModel[modelKey];
  const models = pendingRequests.byAccount[connectionId] || {};
  const nextAccount = Math.max(0, (models[modelKey] || 0) + delta);
  if (nextAccount) {
    models[modelKey] = nextAccount;
    pendingRequests.byAccount[connectionId] = models;
  } else {
    delete models[modelKey];
    if (Object.keys(models).length === 0) delete pendingRequests.byAccount[connectionId];
  }
}

export function getActiveProviders() {
  const providers = new Set();
  for (const group of pendingGroups.values()) {
    if (group.provider) providers.add(group.provider);
  }
  return [...providers];
}

function logPending(phase, provider, model, error = false) {
  const t = new Date().toLocaleTimeString("en-US", { hour12: false, hour: "2-digit", minute: "2-digit", second: "2-digit" });
  console.log(`[${t}] [PENDING] ${phase}${error ? " (ERROR)" : ""} | provider=${provider} | model=${model}`);
}

/**
 * Starts (started=true) or ends one in-flight request. A start returns a handle
 * { finish(failed), touch() }: finish retires exactly this request, touch keeps a
 * long stream alive past the idle timeout. Legacy callers may still end a request
 * with started=false; that retires the oldest request of the same account+model.
 */
export function trackPendingRequest(model, provider, connectionId, started, error = false) {
  // No-auth/free providers still need a stable topology identity.
  const activeConnectionId = connectionId || `direct:${provider || "unknown"}`;
  const key = JSON.stringify([activeConnectionId, model, provider]);
  let group = pendingGroups.get(key);
  if (!started) {
    const finish = group?.requests.values().next().value;
    finish?.(error);
    return;
  }

  if (!group) {
    group = { provider, requests: new Set() };
    pendingGroups.set(key, group);
  }
  const modelKey = provider ? `${model} (${provider})` : model;
  const updateCounts = (delta) => {
    changePendingCount(modelKey, activeConnectionId, delta);
    scheduleStatsEvent("pending");
  };

  const finish = (failed = false) => {
    if (!group.requests.delete(finish)) return;
    clearTimeout(timer);
    if (failed && provider) {
      lastErrorProvider.provider = provider.toLowerCase();
      lastErrorProvider.ts = Date.now();
      clearTimeout(lastErrorProvider.timer);
      lastErrorProvider.timer = setTimeout(() => scheduleStatsEvent("pending"), ERROR_HIGHLIGHT_MS);
      lastErrorProvider.timer.unref?.();
    }
    updateCounts(-1);
    logPending("END", provider, model, failed === true);
    if (!group.requests.size) {
      pendingGroups.delete(key);
      statsEmitter.emit("activity");
    }
  };
  const timer = setTimeout(finish, PENDING_IDLE_TIMEOUT_MS);
  timer.unref?.();
  group.requests.add(finish);
  updateCounts(1);
  logPending("START", provider, model);
  if (group.requests.size === 1) statsEmitter.emit("activity");
  return {
    finish,
    touch() {
      if (group.requests.has(finish)) timer.refresh?.();
    },
  };
}

export async function getActiveRequests() {
  const activeRequests = [];
  const connectionMap = await getConnectionMapCached();

  for (const [connectionId, models] of Object.entries(pendingRequests.byAccount)) {
    for (const [modelKey, count] of Object.entries(models)) {
      if (count > 0) {
        const accountName = connectionMap[connectionId] || `Account ${connectionId.slice(0, 8)}...`;
        const match = modelKey.match(/^(.*) \((.*)\)$/);
        activeRequests.push({
          model: match ? match[1] : modelKey,
          provider: match ? match[2] : "unknown",
          account: accountName, count,
        });
      }
    }
  }

  await ensureRingInitialized();
  const seen = new Set();
  const recentRequests = [...recentRing.items]
    .sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp))
    .map((e) => {
      const t = e.tokens || {};
      return {
        timestamp: e.timestamp, model: e.model, provider: e.provider || "",
        promptTokens: t.prompt_tokens || t.input_tokens || 0,
        completionTokens: t.completion_tokens || t.output_tokens || 0,
        status: e.status || "ok",
      };
    })
    .filter((e) => {
      if (e.promptTokens === 0 && e.completionTokens === 0) return false;
      const minute = e.timestamp ? new Date(e.timestamp).toISOString().slice(0, 16) : "";
      const key = `${e.model}|${e.provider}|${e.promptTokens}|${e.completionTokens}|${minute}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, 20);

  const errorProvider = (Date.now() - lastErrorProvider.ts < ERROR_HIGHLIGHT_MS) ? lastErrorProvider.provider : "";
  const pending = { byModel: { ...pendingRequests.byModel }, byAccount: { ...pendingRequests.byAccount } };
  return { activeRequests, recentRequests, errorProvider, pending };
}

export function saveRequestUsage(entry) {
  return trackAdmissionUsage(lease=>persistRequestUsage(entry,lease));
}

async function persistRequestUsage(entry,lease) {
  // Never persist or return a caller's bearer credential through usage analytics.
  entry = { ...entry, apiKey: usageKeyIdentity(entry.apiKey) };
  for (const field of ["provider", "model", "connectionId", "endpoint", "status", "timestamp"]) {
    if (typeof entry[field] === "string") entry[field] = stripNullBytes(entry[field]);
  }
  try {
    const db = await getDatabase();

    if (!entry.timestamp) entry.timestamp = new Date().toISOString();
    const cost = await calculateCost(entry.provider, entry.model, entry.tokens);
    entry.cost = cost ?? 0;

    const tokens = entry.tokens || {};
    const promptTokens = tokens.prompt_tokens || tokens.input_tokens || 0;
    const completionTokens = tokens.completion_tokens || tokens.output_tokens || 0;
    const dateKey = getLocalDateKey(entry.timestamp);

    let inserted = false;

    // Keep usage writes atomic with a transaction-scoped PostgreSQL lock because usageDaily is
    // a JSON read/modify/write row and concurrent requests would otherwise lose updates.
    await withTransaction(db, async (tx) => {
      await tx.query("SELECT pg_advisory_xact_lock(hashtext($1)) AS locked", ["toprouter:usage-write"]).then(firstRow);

      await tx.query(
        "INSERT INTO usagehistory(timestamp, provider, model, connectionId, apiKey, endpoint, promptTokens, completionTokens, cost, status, tokens, meta) VALUES($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)",
        [
          entry.timestamp, entry.provider || null, entry.model || null,
          entry.connectionId || null, entry.apiKey || null, entry.endpoint || null,
          promptTokens, completionTokens, entry.cost || 0, entry.status || "ok",
          stringifyJson(tokens), stringifyJson({}),
        ]
      );

      const row = await tx.query("SELECT data FROM usagedaily WHERE dateKey = $1", [dateKey]).then(firstRow);
      const day = row ? parseJson(row.data, {}) : {
        requests: 0, promptTokens: 0, completionTokens: 0, cost: 0,
        byProvider: {}, byModel: {}, byAccount: {}, byApiKey: {}, byEndpoint: {},
      };
      aggregateEntryToDay(day, entry);
      await tx.query("INSERT INTO usagedaily(dateKey, data) VALUES($1, $2) ON CONFLICT(dateKey) DO UPDATE SET data = excluded.data", [dateKey, stringifyJson(day)]);

      // Atomic counter increment in same transaction
      const cur = await tx.query(`SELECT value FROM _meta WHERE key = 'totalRequestsLifetime'`).then(firstRow);
      const next = (cur ? parseInt(cur.value, 10) : 0) + 1;
      await tx.query("INSERT INTO _meta(key, value) VALUES('totalRequestsLifetime', $1) ON CONFLICT(key) DO UPDATE SET value = excluded.value", [String(next)]);
      const measuredPrompt = tokens.prompt_tokens ?? tokens.input_tokens;
      const measuredOutput = tokens.completion_tokens ?? tokens.output_tokens;
      const measuredTotal = Number.isSafeInteger(tokens.total_tokens) && tokens.total_tokens >= 0 ? tokens.total_tokens :
        (Number.isSafeInteger(measuredPrompt) && measuredPrompt >= 0 && Number.isSafeInteger(measuredOutput) && measuredOutput >= 0 ? measuredPrompt + measuredOutput : null);
      await recordAdmissionUsage(tx,lease,cost == null ? null : Math.ceil(cost*1000000),measuredTotal);
      // Delivered on commit, so other processes (e.g. the one serving the dashboard stream) refresh in realtime.
      await queueUsageNotification(tx);
      inserted = true;
    });

    if (inserted) {
      pushToRing(entry);
      scheduleStatsEvent("update", 250);
    }
  } catch (e) {
    console.error("Failed to save usage stats:", e);
  }
}

export async function getConnectionUsageWindows(connectionId, now = Date.now()) {
  const db = await getDatabase();
  const windows = [];
  for (const hours of [24, 168, 720]) {
    const row = await db.query(
      "SELECT COUNT(*) AS requests, COALESCE(SUM(promptTokens), 0) AS inputtokens,\n       COALESCE(SUM(completionTokens), 0) AS outputtokens\n       FROM usagehistory WHERE connectionId = $1 AND timestamp >= $2 AND timestamp <= $3",
      [connectionId, new Date(now - hours * 3600000).toISOString(), new Date(now).toISOString()]
    ).then(firstRow);
    windows.push({
      hours, requests: Number(row?.requests || 0),
      inputTokens: Number(row?.inputtokens || 0), outputTokens: Number(row?.outputtokens || 0),
    });
  }
  return { source: "toprouter", windows };
}

export async function getUsageHistory(filter = {}) {
  const db = await getDatabase();
  const conds = [];
  const params = [];

  if (filter.provider) { conds.push("provider = $" + (params.length + 1)); params.push(filter.provider); }
  if (filter.model) { conds.push("model = $" + (params.length + 1)); params.push(filter.model); }
  if (filter.startDate) { conds.push("timestamp >= $" + (params.length + 1)); params.push(new Date(filter.startDate).toISOString()); }
  if (filter.endDate) { conds.push("timestamp <= $" + (params.length + 1)); params.push(new Date(filter.endDate).toISOString()); }

  const where = conds.length ? `WHERE ${conds.join(" AND ")}` : "";
  const rows = await db.query(`SELECT timestamp, provider, model, connectionId, apiKey, endpoint, cost, status, tokens FROM usageHistory ${where} ORDER BY id ASC`, params).then(resultRows);

  return rows.map((r) => ({
    timestamp: r.timestamp, provider: r.provider, model: r.model,
    connectionId: r.connectionId, apiKeyMasked: maskApiKey(r.apiKey), endpoint: r.endpoint,
    cost: r.cost, status: r.status, tokens: parseJson(r.tokens, {}),
  }));
}

async function loadDaysInRange(database, maxDays) {
  if (maxDays == null) {
    return await database.query("SELECT dateKey, data FROM usagedaily").then(resultRows);
  }
  const today = new Date();
  const cutoff = new Date(today.getFullYear(), today.getMonth(), today.getDate() - maxDays + 1);
  const cutoffKey = `${cutoff.getFullYear()}-${String(cutoff.getMonth() + 1).padStart(2, "0")}-${String(cutoff.getDate()).padStart(2, "0")}`;
  return await database.query("SELECT dateKey, data FROM usagedaily WHERE dateKey >= $1", [cutoffKey]).then(resultRows);
}

export async function getUsageStats(period = "all") {
  const db = await getDatabase();

  const [{ getProviderConnections }, { getProviderNodes }] = await Promise.all([
    import("./connectionsRepo.js"),
    import("./nodesRepo.js"),
  ]);

  let allConnections = [];
  try { allConnections = await getProviderConnections(); } catch {}
  const connectionMap = {};
  for (const c of allConnections) connectionMap[c.id] = c.name || c.email || c.id;

  const providerNodeNameMap = {};
  try {
    const nodes = await getProviderNodes();
    for (const n of nodes) if (n.id && n.name) providerNodeNameMap[n.id] = n.name;
  } catch {}

  const apiKeyMap = Object.create(null);
  try {
    const keyRows = await db.query("SELECT id,name,keyHash,keyLast4,createdAt,key FROM apikeys").then(resultRows);
    for (const k of keyRows) {
      const identity = k.keyHash ? "fp:" + k.keyHash : usageKeyIdentity(k.key);
      if (identity) apiKeyMap[identity] = { name:k.name,id:k.id,createdAt:k.createdAt,last4:k.keyLast4 };
    }
  } catch {}

  // recentRequests from live history (last 100 entries enough for 20 deduped)
  const recentRows = await db.query("SELECT timestamp, provider, model, tokens, status FROM usagehistory ORDER BY id DESC LIMIT 100").then(resultRows);
  const seen = new Set();
  const recentRequests = recentRows
    .map((r) => {
      const t = parseJson(r.tokens, {}) || {};
      return {
        timestamp: r.timestamp, model: r.model, provider: r.provider || "",
        promptTokens: t.prompt_tokens || t.input_tokens || 0,
        completionTokens: t.completion_tokens || t.output_tokens || 0,
        status: r.status || "ok",
      };
    })
    .filter((e) => {
      if (e.promptTokens === 0 && e.completionTokens === 0) return false;
      const minute = e.timestamp ? new Date(e.timestamp).toISOString().slice(0, 16) : "";
      const key = `${e.model}|${e.provider}|${e.promptTokens}|${e.completionTokens}|${minute}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, 20);

  const stats = {
    totalRequests: 0,
    totalPromptTokens: 0, totalCachedTokens: 0, totalCompletionTokens: 0, totalCost: 0,
    byProvider: {}, byModel: {}, byAccount: {}, byApiKey: {}, byEndpoint: {},
    last10Minutes: [],
    pending: pendingRequests,
    activeRequests: [],
    recentRequests,
    errorProvider: (Date.now() - lastErrorProvider.ts < ERROR_HIGHLIGHT_MS) ? lastErrorProvider.provider : "",
  };

  // Active requests
  for (const [connectionId, models] of Object.entries(pendingRequests.byAccount)) {
    for (const [modelKey, count] of Object.entries(models)) {
      if (count > 0) {
        const accountName = connectionMap[connectionId] || `Account ${connectionId.slice(0, 8)}...`;
        const match = modelKey.match(/^(.*) \((.*)\)$/);
        stats.activeRequests.push({
          model: match ? match[1] : modelKey,
          provider: match ? match[2] : "unknown",
          account: accountName, count,
        });
      }
    }
  }

  // last10Minutes — query 10min window
  const now = new Date();
  const currentMinuteStart = new Date(Math.floor(now.getTime() / 60000) * 60000);
  const tenMinutesAgo = new Date(currentMinuteStart.getTime() - 9 * 60 * 1000);
  const bucketMap = {};
  for (let i = 0; i < 10; i++) {
    const ts = currentMinuteStart.getTime() - (9 - i) * 60 * 1000;
    bucketMap[ts] = { requests: 0, promptTokens: 0, completionTokens: 0, cost: 0 };
    stats.last10Minutes.push(bucketMap[ts]);
  }
  const recent10 = await db.query(
    "SELECT timestamp, promptTokens, completionTokens, cost\n     FROM usagehistory WHERE timestamp >= $1 AND timestamp <= $2",
    [tenMinutesAgo.toISOString(), now.toISOString()]
  ).then(resultRows);
  for (const r of recent10) {
    const minuteStart = Math.floor(new Date(r.timestamp).getTime() / 60000) * 60000;
    if (bucketMap[minuteStart]) {
      bucketMap[minuteStart].requests += 1;
      bucketMap[minuteStart].promptTokens += Number(r.promptTokens) || 0;
      bucketMap[minuteStart].completionTokens += Number(r.completionTokens) || 0;
      bucketMap[minuteStart].cost += Number(r.cost) || 0;
    }
  }

  const useDailySummary = period !== "24h" && period !== "today";

  if (useDailySummary) {
    const periodDays = { "7d": 7, "30d": 30, "60d": 60 };
    const maxDays = periodDays[period] || null;
    const dayRows = await loadDaysInRange(db, maxDays);

    for (const dr of dayRows) {
      const dateKey = dr.dateKey;
      const day = parseJson(dr.data, {});
      stats.totalPromptTokens += day.promptTokens || 0;
      stats.totalCachedTokens += day.cachedTokens || 0;
      stats.totalCompletionTokens += day.completionTokens || 0;
      stats.totalCost += day.cost || 0;

      for (const [prov, p] of Object.entries(day.byProvider || {})) {
        if (!stats.byProvider[prov]) stats.byProvider[prov] = { requests: 0, promptTokens: 0, completionTokens: 0, cost: 0 };
        stats.byProvider[prov].requests += p.requests || 0;
        stats.byProvider[prov].promptTokens += p.promptTokens || 0;
        stats.byProvider[prov].cachedTokens = (stats.byProvider[prov].cachedTokens || 0) + (p.cachedTokens || 0);
        stats.byProvider[prov].completionTokens += p.completionTokens || 0;
        stats.byProvider[prov].cost += p.cost || 0;
      }

      for (const [mk, m] of Object.entries(day.byModel || {})) {
        const rawModel = m.rawModel || mk.split("|")[0];
        const provider = m.provider || mk.split("|")[1] || "";
        const statsKey = provider ? `${rawModel} (${provider})` : rawModel;
        const providerDisplayName = providerNodeNameMap[provider] || provider;
        if (!stats.byModel[statsKey]) {
          stats.byModel[statsKey] = { requests: 0, promptTokens: 0, completionTokens: 0, cost: 0, rawModel, provider: providerDisplayName, lastUsed: dateKey };
        }
        stats.byModel[statsKey].requests += m.requests || 0;
        stats.byModel[statsKey].promptTokens += m.promptTokens || 0;
        stats.byModel[statsKey].cachedTokens = (stats.byModel[statsKey].cachedTokens || 0) + (m.cachedTokens || 0);
        stats.byModel[statsKey].completionTokens += m.completionTokens || 0;
        stats.byModel[statsKey].cost += m.cost || 0;
        if (dateKey > (stats.byModel[statsKey].lastUsed || "")) stats.byModel[statsKey].lastUsed = dateKey;
      }

      for (const [connId, a] of Object.entries(day.byAccount || {})) {
        const accountName = connectionMap[connId] || `Account ${connId.slice(0, 8)}...`;
        const rawModel = a.rawModel || "";
        const provider = a.provider || "";
        const providerDisplayName = providerNodeNameMap[provider] || provider;
        const accountKey = `${rawModel} (${provider} - ${accountName})`;
        if (!stats.byAccount[accountKey]) {
          stats.byAccount[accountKey] = { requests: 0, promptTokens: 0, completionTokens: 0, cost: 0, rawModel, provider: providerDisplayName, connectionId: connId, accountName, lastUsed: dateKey };
        }
        stats.byAccount[accountKey].requests += a.requests || 0;
        stats.byAccount[accountKey].promptTokens += a.promptTokens || 0;
        stats.byAccount[accountKey].cachedTokens = (stats.byAccount[accountKey].cachedTokens || 0) + (a.cachedTokens || 0);
        stats.byAccount[accountKey].completionTokens += a.completionTokens || 0;
        stats.byAccount[accountKey].cost += a.cost || 0;
        if (dateKey > (stats.byAccount[accountKey].lastUsed || "")) stats.byAccount[accountKey].lastUsed = dateKey;
      }

      for (const ak of Object.values(day.byApiKey || {})) {
        const rawModel = ak.rawModel || "";
        const provider = ak.provider || "";
        const providerDisplayName = providerNodeNameMap[provider] || provider;
        const apiKeyVal = usageKeyIdentity(ak.apiKey);
        const keyInfo = apiKeyVal ? apiKeyMap[apiKeyVal] : null;
        const apiKeyMasked = keyInfo?.last4 ? "••••" + keyInfo.last4 : maskApiKey(apiKeyVal);
        const keyName = keyInfo?.name || (apiKeyVal ? apiKeyMasked : "Local (No API Key)");
        const apiKeyKey = apiKeyVal || "local-no-key";
        const akKey = `${apiKeyKey}|${rawModel}|${provider || "unknown"}`;
        if (!stats.byApiKey[akKey]) {
          stats.byApiKey[akKey] = { requests: 0, promptTokens: 0, cachedTokens: 0, completionTokens: 0, cost: 0, rawModel, provider: providerDisplayName, apiKeyMasked, keyName, apiKeyKey, lastUsed: dateKey };
        }
        stats.byApiKey[akKey].requests += ak.requests || 0;
        stats.byApiKey[akKey].promptTokens += ak.promptTokens || 0;
        stats.byApiKey[akKey].cachedTokens = (stats.byApiKey[akKey].cachedTokens || 0) + (ak.cachedTokens || 0);
        stats.byApiKey[akKey].completionTokens += ak.completionTokens || 0;
        stats.byApiKey[akKey].cost += ak.cost || 0;
        if (dateKey > (stats.byApiKey[akKey].lastUsed || "")) stats.byApiKey[akKey].lastUsed = dateKey;
      }

      for (const [epKey, ep] of Object.entries(day.byEndpoint || {})) {
        const endpoint = ep.endpoint || epKey.split("|")[0] || "Unknown";
        const rawModel = ep.rawModel || "";
        const provider = ep.provider || "";
        const providerDisplayName = providerNodeNameMap[provider] || provider;
        if (!stats.byEndpoint[epKey]) {
          stats.byEndpoint[epKey] = { requests: 0, promptTokens: 0, cachedTokens: 0, completionTokens: 0, cost: 0, endpoint, rawModel, provider: providerDisplayName, lastUsed: dateKey };
        }
        stats.byEndpoint[epKey].requests += ep.requests || 0;
        stats.byEndpoint[epKey].promptTokens += ep.promptTokens || 0;
        stats.byEndpoint[epKey].cachedTokens = (stats.byEndpoint[epKey].cachedTokens || 0) + (ep.cachedTokens || 0);
        stats.byEndpoint[epKey].completionTokens += ep.completionTokens || 0;
        stats.byEndpoint[epKey].cost += ep.cost || 0;
        if (dateKey > (stats.byEndpoint[epKey].lastUsed || "")) stats.byEndpoint[epKey].lastUsed = dateKey;
      }
    }

    // Overlay precise lastUsed timestamps from history using SQL MAX per group
    const overlayCutoff = maxDays ? Date.now() - maxDays * 86400000 : 0;
    const modelMaxTs = await db.query(
      "SELECT provider, model, MAX(timestamp) as maxTs FROM usagehistory WHERE timestamp >= $1 GROUP BY provider, model",
      [new Date(overlayCutoff).toISOString()]
    ).then(resultRows);
    const modelTsMap = {};
    for (const r of modelMaxTs) {
      const key = r.provider ? `${r.model} (${r.provider})` : r.model;
      modelTsMap[key] = r.maxTs;
    }
    for (const [modelKey, ts] of Object.entries(modelTsMap)) {
      if (stats.byModel[modelKey]) stats.byModel[modelKey].lastUsed = ts;
    }

    const accountMaxTs = await db.query(
      "SELECT connectionId, provider, model, MAX(timestamp) as maxTs FROM usagehistory WHERE timestamp >= $1 AND connectionId IS NOT NULL GROUP BY connectionId, provider, model",
      [new Date(overlayCutoff).toISOString()]
    ).then(resultRows);
    const accountTsMap = {};
    for (const r of accountMaxTs) {
      const accountName = connectionMap[r.connectionId] || `Account ${r.connectionId.slice(0, 8)}...`;
      const key = `${r.model} (${r.provider} - ${accountName})`;
      if (!accountTsMap[key] || r.maxTs > accountTsMap[key]) accountTsMap[key] = r.maxTs;
    }
    for (const [accountKey, ts] of Object.entries(accountTsMap)) {
      if (stats.byAccount[accountKey]) stats.byAccount[accountKey].lastUsed = ts;
    }

    const apiKeyMaxTs = await db.query(
      "SELECT apiKey, provider, model, MAX(timestamp) as maxTs FROM usagehistory WHERE timestamp >= $1 GROUP BY apiKey, provider, model",
      [new Date(overlayCutoff).toISOString()]
    ).then(resultRows);
    const apiKeyTsMap = {};
    for (const r of apiKeyMaxTs) {
      const apiKeyKey = `${usageKeyIdentity(r.apiKey) || "local-no-key"}|${r.model}|${r.provider || "unknown"}`;
      if (!apiKeyTsMap[apiKeyKey] || r.maxTs > apiKeyTsMap[apiKeyKey]) apiKeyTsMap[apiKeyKey] = r.maxTs;
    }
    for (const [apiKeyKey, ts] of Object.entries(apiKeyTsMap)) {
      if (stats.byApiKey[apiKeyKey]) stats.byApiKey[apiKeyKey].lastUsed = ts;
    }

    const endpointMaxTs = await db.query(
      "SELECT endpoint, provider, model, MAX(timestamp) as maxTs FROM usagehistory WHERE timestamp >= $1 GROUP BY endpoint, provider, model",
      [new Date(overlayCutoff).toISOString()]
    ).then(resultRows);
    const endpointTsMap = {};
    for (const r of endpointMaxTs) {
      const endpoint = r.endpoint || "Unknown";
      const key = `${endpoint}|${r.model}|${r.provider || "unknown"}`;
      if (!endpointTsMap[key] || r.maxTs > endpointTsMap[key]) endpointTsMap[key] = r.maxTs;
    }
    for (const [endpointKey, ts] of Object.entries(endpointTsMap)) {
      if (stats.byEndpoint[endpointKey]) stats.byEndpoint[endpointKey].lastUsed = ts;
    }
  } else {
    // 24h / today: live history
    let cutoff;
    if (period === "today") {
      const startOfDay = new Date();
      startOfDay.setHours(0, 0, 0, 0);
      cutoff = startOfDay.toISOString();
    } else {
      cutoff = new Date(Date.now() - PERIOD_MS["24h"]).toISOString();
    }
    const filtered = await db.query(
      "SELECT timestamp, provider, model, connectionId, apiKey, endpoint, promptTokens, completionTokens, cost, tokens FROM usagehistory WHERE timestamp >= $1",
      [cutoff]
    ).then(resultRows);

    for (const r of filtered) {
      const tokens = parseJson(r.tokens, {}) || {};
      const promptTokens = tokens.prompt_tokens ?? tokens.input_tokens ?? (Number(r.promptTokens) || 0);
      const completionTokens = tokens.completion_tokens ?? tokens.output_tokens ?? (Number(r.completionTokens) || 0);
      const cachedTokens = getCachedTokens(tokens);
      const entryCost = r.cost || 0;
      const providerDisplayName = providerNodeNameMap[r.provider] || r.provider;

      stats.totalPromptTokens += promptTokens;
      stats.totalCachedTokens += cachedTokens;
      stats.totalCompletionTokens += completionTokens;
      stats.totalCost += entryCost;

      if (!stats.byProvider[r.provider]) stats.byProvider[r.provider] = { requests: 0, promptTokens: 0, cachedTokens: 0, completionTokens: 0, cost: 0 };
      stats.byProvider[r.provider].requests++;
      stats.byProvider[r.provider].promptTokens += promptTokens;
      stats.byProvider[r.provider].cachedTokens += cachedTokens;
      stats.byProvider[r.provider].completionTokens += completionTokens;
      stats.byProvider[r.provider].cost += entryCost;

      const modelKey = r.provider ? `${r.model} (${r.provider})` : r.model;
      if (!stats.byModel[modelKey]) {
        stats.byModel[modelKey] = { requests: 0, promptTokens: 0, cachedTokens: 0, completionTokens: 0, cost: 0, rawModel: r.model, provider: providerDisplayName, lastUsed: r.timestamp };
      }
      stats.byModel[modelKey].requests++;
      stats.byModel[modelKey].promptTokens += promptTokens;
      stats.byModel[modelKey].cachedTokens += cachedTokens;
      stats.byModel[modelKey].completionTokens += completionTokens;
      stats.byModel[modelKey].cost += entryCost;
      if (r.timestamp > stats.byModel[modelKey].lastUsed) stats.byModel[modelKey].lastUsed = r.timestamp;

      if (r.connectionId) {
        const accountName = connectionMap[r.connectionId] || `Account ${r.connectionId.slice(0, 8)}...`;
        const accountKey = `${r.model} (${r.provider} - ${accountName})`;
        if (!stats.byAccount[accountKey]) {
          stats.byAccount[accountKey] = { requests: 0, promptTokens: 0, cachedTokens: 0, completionTokens: 0, cost: 0, rawModel: r.model, provider: providerDisplayName, connectionId: r.connectionId, accountName, lastUsed: r.timestamp };
        }
        stats.byAccount[accountKey].requests++;
        stats.byAccount[accountKey].promptTokens += promptTokens;
        stats.byAccount[accountKey].cachedTokens += cachedTokens;
        stats.byAccount[accountKey].completionTokens += completionTokens;
        stats.byAccount[accountKey].cost += entryCost;
        if (r.timestamp > stats.byAccount[accountKey].lastUsed) stats.byAccount[accountKey].lastUsed = r.timestamp;
      }

      if (r.apiKey && typeof r.apiKey === "string") {
        const identity = usageKeyIdentity(r.apiKey);
        const keyInfo = apiKeyMap[identity];
        const apiKeyMasked = keyInfo?.last4 ? "••••" + keyInfo.last4 : maskApiKey(identity);
        const keyName = keyInfo?.name || apiKeyMasked;
        const akKey = `${identity}|${r.model}|${r.provider || "unknown"}`;
        if (!stats.byApiKey[akKey]) {
          stats.byApiKey[akKey] = { requests: 0, promptTokens: 0, cachedTokens: 0, completionTokens: 0, cost: 0, rawModel: r.model, provider: providerDisplayName, apiKeyMasked, keyName, apiKeyKey: identity, lastUsed: r.timestamp };
        }
        const ake = stats.byApiKey[akKey];
        ake.requests++; ake.promptTokens += promptTokens; ake.cachedTokens += cachedTokens; ake.completionTokens += completionTokens; ake.cost += entryCost;
        if (r.timestamp > ake.lastUsed) ake.lastUsed = r.timestamp;
      } else {
        const localKey = `local-no-key|${r.model}|${r.provider || "unknown"}`;
        if (!stats.byApiKey[localKey]) {
          stats.byApiKey[localKey] = { requests: 0, promptTokens: 0, cachedTokens: 0, completionTokens: 0, cost: 0, rawModel: r.model, provider: providerDisplayName, apiKeyMasked: null, keyName: "Local (No API Key)", apiKeyKey: "local-no-key", lastUsed: r.timestamp };
        }
        const ake = stats.byApiKey[localKey];
        ake.requests++; ake.promptTokens += promptTokens; ake.cachedTokens += cachedTokens; ake.completionTokens += completionTokens; ake.cost += entryCost;
        if (r.timestamp > ake.lastUsed) ake.lastUsed = r.timestamp;
      }

      const endpoint = r.endpoint || "Unknown";
      const epKey = `${endpoint}|${r.model}|${r.provider || "unknown"}`;
      if (!stats.byEndpoint[epKey]) {
        stats.byEndpoint[epKey] = { requests: 0, promptTokens: 0, cachedTokens: 0, completionTokens: 0, cost: 0, endpoint, rawModel: r.model, provider: providerDisplayName, lastUsed: r.timestamp };
      }
      const epe = stats.byEndpoint[epKey];
      epe.requests++; epe.promptTokens += promptTokens; epe.cachedTokens += cachedTokens; epe.completionTokens += completionTokens; epe.cost += entryCost;
      if (r.timestamp > epe.lastUsed) epe.lastUsed = r.timestamp;
    }
  }

  stats.totalRequests = Object.values(stats.byProvider).reduce((sum, p) => sum + (p.requests || 0), 0);
  // Custom provider nodes are keyed by generated ids; label them by node name.
  for (const [id, entry] of Object.entries(stats.byProvider)) entry.name = providerNodeNameMap[id] || id;

  return stats;
}

export async function getChartData(period = "7d") {
  const db = await getDatabase();
  const now = Date.now();

  if (period === "today") {
    const bucketCount = 24;
    const bucketMs = 3600000;
    const startOfDay = new Date();
    startOfDay.setHours(0, 0, 0, 0);
    const startTime = startOfDay.getTime();
    const endTime = startTime + bucketCount * bucketMs;
    const labelFn = (ts) => new Date(ts).toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", hour12: false });
    const buckets = Array.from({ length: bucketCount }, (_, i) => ({ label: labelFn(startTime + i * bucketMs), tokens: 0, cost: 0 }));

    const rows = await db.query(
      "SELECT timestamp, promptTokens, completionTokens, cost\n       FROM usagehistory WHERE timestamp >= $1 AND timestamp < $2",
      [new Date(startTime).toISOString(), new Date(endTime).toISOString()]
    ).then(resultRows);
    for (const r of rows) {
      const t = new Date(r.timestamp).getTime();
      if (t < startTime || t >= endTime) continue;
      const idx = Math.floor((t - startTime) / bucketMs);
      if (idx >= 0 && idx < bucketCount) {
        buckets[idx].tokens += (Number(r.promptTokens) || 0) + (Number(r.completionTokens) || 0);
        buckets[idx].cost += Number(r.cost) || 0;
      }
    }
    return buckets;
  }

  if (period === "24h") {
    const bucketCount = 24;
    const bucketMs = 3600000;
    const labelFn = (ts) => new Date(ts).toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", hour12: false });
    const startTime = now - bucketCount * bucketMs;
    const buckets = Array.from({ length: bucketCount }, (_, i) => ({ label: labelFn(startTime + i * bucketMs), tokens: 0, cost: 0 }));

    const rows = await db.query(
      "SELECT timestamp, promptTokens, completionTokens, cost\n       FROM usagehistory WHERE timestamp >= $1 AND timestamp <= $2",
      [new Date(startTime).toISOString(), new Date(now).toISOString()]
    ).then(resultRows);
    for (const r of rows) {
      const t = new Date(r.timestamp).getTime();
      if (t < startTime || t > now) continue;
      const idx = Math.min(Math.floor((t - startTime) / bucketMs), bucketCount - 1);
      if (idx >= 0 && idx < bucketCount) {
        buckets[idx].tokens += (Number(r.promptTokens) || 0) + (Number(r.completionTokens) || 0);
        buckets[idx].cost += Number(r.cost) || 0;
      }
    }
    return buckets;
  }

  const bucketCount = period === "7d" ? 7 : period === "30d" ? 30 : 60;
  const today = new Date();
  const labelFn = (d) => d.toLocaleDateString("en-US", { month: "short", day: "numeric" });

  // Build map of dateKey → day data
  const dayRows = await loadDaysInRange(db, bucketCount);
  const dayMap = {};
  for (const r of dayRows) dayMap[r.dateKey] = parseJson(r.data, {});

  return Array.from({ length: bucketCount }, (_, i) => {
    const d = new Date(today);
    d.setDate(d.getDate() - (bucketCount - 1 - i));
    const dateKey = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    const dayData = dayMap[dateKey];
    return {
      label: labelFn(d),
      tokens: dayData ? (dayData.promptTokens || 0) + (dayData.completionTokens || 0) : 0,
      cost: dayData ? (dayData.cost || 0) : 0,
    };
  });
}

function formatLogDate(date = new Date()) {
  const pad = (n) => String(n).padStart(2, "0");
  return `${pad(date.getDate())}-${pad(date.getMonth() + 1)}-${date.getFullYear()} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

// No-op: request log is now derived from usageHistory table on read.
export async function appendRequestLog() {}

export async function getRecentLogs(limit = 200) {
  try {
    const db = await getDatabase();
    const rows = await db.query(
      "SELECT timestamp, provider, model, connectionId, promptTokens, completionTokens, status, tokens FROM usagehistory ORDER BY id DESC LIMIT $1",
      [limit],
    ).then(resultRows);
    if (!rows.length) return [];

    const connMap = {};
    try {
      const { getProviderConnections } = await import("./connectionsRepo.js");
      const connections = await getProviderConnections();
      for (const c of connections) connMap[c.id] = c.name || c.email || "";
    } catch {}

    return rows.map((r) => {
      const ts = formatLogDate(new Date(r.timestamp));
      const p = r.provider?.toUpperCase() || "-";
      const m = r.model || "-";
      const account = connMap[r.connectionId] || (r.connectionId ? r.connectionId.slice(0, 8) : "-");
      const tk = r.tokens ? parseJson(r.tokens, {}) : {};
      const sent = r.promptTokens ?? tk.prompt_tokens ?? "-";
      const received = r.completionTokens ?? tk.completion_tokens ?? "-";
      return `${ts} | ${m} | ${p} | ${account} | ${sent} | ${received} | ${r.status || "-"}`;
    });
  } catch (e) {
    console.error("[usageRepo] getRecentLogs failed:", e.message);
    return [];
  }
}