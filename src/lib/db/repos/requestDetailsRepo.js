import { firstRow, resultRows, withTransaction } from "../queryResults.js";
import { stripNullBytes } from "../helpers/nullBytes.js";
import { getDatabase } from "../driver.js";
import { redactTracePayload } from "../../observability/trace.js";
import { parseJson, stringifyJson } from "../helpers/jsonCol.js";

const DEFAULT_MAX_RECORDS = 200;
const DEFAULT_BATCH_SIZE = 20;
const DEFAULT_FLUSH_INTERVAL_MS = 5000;
const DEFAULT_MAX_JSON_SIZE = 5 * 1024;
const CONFIG_CACHE_TTL_MS = 5000;

let cachedConfig = null;
let cachedConfigTs = 0;

function envNumber(name, fallback) {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return fallback;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

async function getObservabilityConfig() {
  if (cachedConfig && (Date.now() - cachedConfigTs) < CONFIG_CACHE_TTL_MS) return cachedConfig;
  try {
    const { getSettings } = await import("./settingsRepo.js");
    const settings = await getSettings();
    const envRequestLogs = process.env.ENABLE_REQUEST_LOGS;
    if (envRequestLogs !== undefined) {
      const enabled = envRequestLogs.toLowerCase() === "true";
      cachedConfig = {
        enabled,
        // Explicit deployment env wins over UI/default settings. This keeps
        // production observability deterministic after PM2/server restarts.
        maxRecords: envNumber("OBSERVABILITY_MAX_RECORDS", settings.observabilityMaxRecords || DEFAULT_MAX_RECORDS),
        batchSize: envNumber("OBSERVABILITY_BATCH_SIZE", settings.observabilityBatchSize || DEFAULT_BATCH_SIZE),
        flushIntervalMs: envNumber("OBSERVABILITY_FLUSH_INTERVAL_MS", settings.observabilityFlushIntervalMs || DEFAULT_FLUSH_INTERVAL_MS),
        maxJsonSize: Math.min(512, envNumber("OBSERVABILITY_MAX_JSON_SIZE", settings.observabilityMaxJsonSize || 64)) * 1024,
      };
      cachedConfigTs = Date.now();
      return cachedConfig;
    }
    const envFallback = process.env.OBSERVABILITY_ENABLED !== "false";
    const uiFlag = typeof settings.enableObservability === "boolean";
    const enabled = uiFlag
      ? settings.enableObservability
      : envFallback;

    cachedConfig = {
      enabled,
      maxRecords: envNumber("OBSERVABILITY_MAX_RECORDS", settings.observabilityMaxRecords || DEFAULT_MAX_RECORDS),
      batchSize: envNumber("OBSERVABILITY_BATCH_SIZE", settings.observabilityBatchSize || DEFAULT_BATCH_SIZE),
      flushIntervalMs: envNumber("OBSERVABILITY_FLUSH_INTERVAL_MS", settings.observabilityFlushIntervalMs || DEFAULT_FLUSH_INTERVAL_MS),
      maxJsonSize: Math.min(512, envNumber("OBSERVABILITY_MAX_JSON_SIZE", settings.observabilityMaxJsonSize || 64)) * 1024,
    };
  } catch {
    cachedConfig = {
      enabled: false,
      maxRecords: DEFAULT_MAX_RECORDS,
      batchSize: DEFAULT_BATCH_SIZE,
      flushIntervalMs: DEFAULT_FLUSH_INTERVAL_MS,
      maxJsonSize: DEFAULT_MAX_JSON_SIZE,
    };
  }
  cachedConfigTs = Date.now();
  return cachedConfig;
}

let writeBuffer = [];
let flushTimer = null;
let isFlushing = false;
let retryDelayMs = 1000;
let retryScheduled = false;
let droppedDiagnostics = 0;
const MAX_QUEUED_DETAILS = 256;

function sanitizeHeaders(headers) {
  if (!headers || typeof headers !== "object") return {};
  const sensitiveKeys = ["authorization", "x-api-key", "cookie", "token", "api-key"];
  const sanitized = { ...headers };
  for (const key of Object.keys(sanitized)) {
    if (sensitiveKeys.some((s) => key.toLowerCase().includes(s))) delete sanitized[key];
  }
  return sanitized;
}

export const __test__ = { sanitizeHeaders };

function generateDetailId(model) {
  const timestamp = new Date().toISOString();
  const random = Math.random().toString(36).substring(2, 8);
  const modelPart = model ? model.replace(/[^a-zA-Z0-9-]/g, "-") : "unknown";
  return `${timestamp}-${random}-${modelPart}`;
}

function truncateField(obj, maxSize) {
  const safe = redactTracePayload(obj || {});
  const str = JSON.stringify(safe);
  if (str.length > maxSize) {
    return { _truncated: true, _originalSize: str.length, _preview: str.slice(0, Math.min(2000, maxSize)) };
  }
  return safe;
}

async function flushToDatabase() {
  if (isFlushing) return;
  if (writeBuffer.length === 0) return;
  isFlushing = true;
  let items = null;
  try {
    // Bounded transactions preserve order without monopolizing the database.
    while (writeBuffer.length > 0) {
      const config = await getObservabilityConfig();
      items = writeBuffer.splice(0, Math.min(100, Math.max(1, config.batchSize)));
      const db = await getDatabase();

      await withTransaction(db, async (tx) => {
        for (const item of items) {
          if (!item.id) item.id = generateDetailId(item.model);
          if (!item.timestamp) item.timestamp = new Date().toISOString();
          if (item.request?.headers) item.request.headers = sanitizeHeaders(item.request.headers);

          const record = {
            id: item.id,
            provider: item.provider || null,
            model: item.model || null,
            connectionId: item.connectionId || null,
            timestamp: item.timestamp,
            status: item.status || null,
            latency: item.latency || {},
            tokens: item.tokens || {},
            request: truncateField(item.request, config.maxJsonSize),
            providerRequest: truncateField(item.providerRequest, config.maxJsonSize),
            providerResponse: truncateField(item.providerResponse, config.maxJsonSize),
            response: truncateField(item.response, config.maxJsonSize),
            pxpipe: item.pxpipe || undefined,
            routeGroup: item.routeGroup || undefined,
            trace: item.trace ? {
              ...item.trace,
              stages: (item.trace.stages || []).map((stage) => ({
                ...stage,
                data: stage.captured ? truncateField(stage.data, config.maxJsonSize) : null,
              })),
            } : null,
          };

          await tx.query(
            "INSERT INTO requestdetails(id, timestamp, provider, model, connectionId, status, data) VALUES($1, $2, $3, $4, $5, $6, $7) ON CONFLICT(id) DO UPDATE SET timestamp = excluded.timestamp, provider = excluded.provider, model = excluded.model, connectionId = excluded.connectionId, status = excluded.status, data = excluded.data WHERE (excluded.status <> 'pending' OR COALESCE(requestdetails.status, '') NOT IN ('success', 'error'))",
            [record.id, record.timestamp, record.provider, record.model, record.connectionId, record.status, stringifyJson(record)]
          );
        }

        const cnt = await tx.query("SELECT COUNT(*) as c FROM requestdetails").then(firstRow);
        if (cnt && cnt.c > config.maxRecords) {
          await tx.query(
            "DELETE FROM requestdetails WHERE id IN (SELECT id FROM requestdetails ORDER BY timestamp ASC LIMIT $1)",
            [cnt.c - config.maxRecords]
          );
        }
      });
      items = null; // This batch committed; never retry it.
      retryDelayMs = 1000;
    }
  } catch (e) {
    // A failed transaction rolls back: restore rows before later requests.
    // Trigger an exponential retry even when no additional request arrives.
    if (items?.length) writeBuffer.unshift(...items);
    retryDelayMs = Math.min(60000, retryDelayMs * 2);
    console.error("[requestDetailsRepo] Batch write failed (retry queued):", redactTracePayload(e?.message || String(e)));
    if (!flushTimer) {
      retryScheduled = true;
      flushTimer = setTimeout(() => {
        flushTimer = null;
        retryScheduled = false;
        void flushToDatabase();
      }, retryDelayMs);
      flushTimer.unref?.();
    }
  } finally {
    isFlushing = false;
  }
}

export async function saveRequestDetail(detail) {
  const config = await getObservabilityConfig();
  if (!config.enabled) {return;}

  // Bound raw prompts/images *before* queuing. Waiting for database writes
  // must never hold full 100MB request bodies or OAuth credentials in memory.
  const sanitized = redactTracePayload(detail);
  // PostgreSQL TEXT does not accept embedded NUL bytes. Normalize only
  // indexed diagnostic fields; keep structured JSON payloads intact.
  for (const field of ["id", "timestamp", "provider", "model", "connectionId", "status"]) {
    if (typeof sanitized[field] === "string") sanitized[field] = stripNullBytes(sanitized[field]);
  }
  for (const field of ["request", "providerRequest", "providerResponse", "response"]) {
    if (sanitized[field] !== undefined) sanitized[field] = truncateField(sanitized[field], config.maxJsonSize);
  }
  if (sanitized.trace?.stages) {
    sanitized.trace.stages = sanitized.trace.stages.map(stage => ({
      ...stage,
      data: stage.captured ? truncateField(stage.data, config.maxJsonSize) : null,
    }));
  }
  writeBuffer.push(sanitized);
  if (writeBuffer.length > MAX_QUEUED_DETAILS) {
    const excess = writeBuffer.length - MAX_QUEUED_DETAILS;
    writeBuffer.splice(0, excess);
    droppedDiagnostics += excess;
    if (droppedDiagnostics === excess || droppedDiagnostics % 100 === 0) {
      console.warn("[requestDetailsRepo] Database backlog overflow; dropped diagnostic records:", droppedDiagnostics);
    }
  }

  // Respect exponential backoff when the DB is unavailable.
  if (retryScheduled) return;

  // Trigger immediate flush if batch threshold reached.
  // flushToDatabase() drains entire buffer in a loop, so all pushes during await are persisted.
  if (writeBuffer.length >= config.batchSize) {
    if (flushTimer) { clearTimeout(flushTimer); flushTimer = null; }
    flushToDatabase().catch((e) => console.error("[requestDetailsRepo] flush err:", e));
  } else if (!flushTimer) {
    flushTimer = setTimeout(() => {
      flushTimer = null;
      flushToDatabase().catch(() => {});
    }, config.flushIntervalMs);
  }
}

export async function getRequestDetails(filter = {}) {
  const db = await getDatabase();
  const conds = [];
  const params = [];

  if (filter.provider) { conds.push("provider = $" + (params.length + 1)); params.push(filter.provider); }
  if (filter.model) { conds.push("model = $" + (params.length + 1)); params.push(filter.model); }
  if (filter.id) { conds.push("id = $" + (params.length + 1)); params.push(filter.id); }
  if (filter.connectionId) { conds.push("connectionId = $" + (params.length + 1)); params.push(filter.connectionId); }
  if (filter.status) { conds.push("status = $" + (params.length + 1)); params.push(filter.status); }
  if (filter.startDate) { conds.push("timestamp >= $" + (params.length + 1)); params.push(new Date(filter.startDate).toISOString()); }
  if (filter.endDate) { conds.push("timestamp <= $" + (params.length + 1)); params.push(new Date(filter.endDate).toISOString()); }

  const where = conds.length ? `WHERE ${conds.join(" AND ")}` : "";
  const cntRow = await db.query(`SELECT COUNT(*) as c FROM requestDetails ${where}`, params).then(firstRow);
  const totalItems = Number(cntRow?.c ?? 0);

  const page = filter.page || 1;
  const pageSize = filter.pageSize || 50;
  const totalPages = Math.ceil(totalItems / pageSize);
  const offset = (page - 1) * pageSize;

  const rows = await db.query(
    `SELECT data FROM requestDetails ${where} ORDER BY timestamp DESC, id DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, pageSize, offset]
  ).then(resultRows);
  const details = rows.map((r) => parseJson(r.data, {}));

  return {
    details,
    pagination: { page, pageSize, totalItems, totalPages, hasNext: page < totalPages, hasPrev: page > 1 },
  };
}

export async function getRequestDetailById(id) {
  const db = await getDatabase();
  const row = await db.query("SELECT data FROM requestdetails WHERE id = $1", [id]).then(firstRow);
  return row ? parseJson(row.data, null) : null;
}

/**
 * Resolve a single original client request to its provider attempts.
 * Parameterized PostgreSQL LIKE prefilters TEXT JSON;
 * the second exact match excludes accidental matches elsewhere in payloads.
 * Only minimal metadata is returned, never prompt/tool/output bodies.
 */
export async function getRequestGroupAttempts(parentTraceId) {
  if (!/^group_[a-f0-9-]{36}$/i.test(parentTraceId || "")) return { attempts: [], truncated: false };
  const db = await getDatabase();
  const rows = await db.query(
    "SELECT data FROM requestdetails WHERE data LIKE $1 ORDER BY timestamp DESC LIMIT 201",
    ["%" + parentTraceId + "%"]
  ).then(resultRows);
  const attempts = rows.map(row => parseJson(row.data, null)).filter(row =>
    (row?.routeGroup?.parentTraceId || row?.trace?.metadata?.routeGroup?.parentTraceId) === parentTraceId
  ).map(row => {
    const group = row.routeGroup || row.trace?.metadata?.routeGroup || {};
    return {
      id: row.id, attemptIndex: Number(group.attemptIndex) || 0,
      timestamp: row.timestamp || null,
      provider: String(row.provider || "unknown").slice(0, 100),
      model: String(row.model || "unknown").slice(0, 130),
      status: row.status || "unknown",
      httpStatus: row.trace?.upstreamStatus ?? row.response?.status ?? null,
      totalMs: Number(row.latency?.total) || 0,
      ttftMs: Number(row.latency?.ttft) || 0,
    };
  }).sort((a,b) => a.attemptIndex - b.attemptIndex || String(a.timestamp).localeCompare(String(b.timestamp)));
  return { attempts: attempts.slice(0, 200), truncated: rows.length > 200 };
}

// DISTINCT provider list from requestDetails (provider column)
export async function getDistinctProviders() {
  const db = await getDatabase();
  const rows = await db.query(
    "SELECT DISTINCT provider FROM requestdetails WHERE provider IS NOT NULL AND provider != '' ORDER BY provider ASC"
  ).then(resultRows);
  return rows.map((r) => r.provider).filter(Boolean);
}

const _shutdownHandler = async () => {
  if (flushTimer) { clearTimeout(flushTimer); flushTimer = null; }
  if (writeBuffer.length > 0) await flushToDatabase();
};

function ensureShutdownHandler() {
  process.off("beforeExit", _shutdownHandler);
  process.off("SIGINT", _shutdownHandler);
  process.off("SIGTERM", _shutdownHandler);
  process.off("exit", _shutdownHandler);

  process.on("beforeExit", _shutdownHandler);
  process.on("SIGINT", _shutdownHandler);
  process.on("SIGTERM", _shutdownHandler);
  process.on("exit", _shutdownHandler);
}

ensureShutdownHandler();