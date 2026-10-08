/**
 * Privacy-safe operational metrics from completed request detail rows.
 * Never returns prompts, API keys, credentials or raw provider messages.
 */
import { createHash } from "node:crypto";

const accountTag = id => id ? createHash("sha256").update(String(id)).digest("hex").slice(0, 10) : null;
const validNumber = v => Number.isFinite(Number(v)) && Number(v) >= 0 ? Number(v) : 0;
export function percentile(values, p) {
  if (!values.length) return null;
  const sorted = values.filter(v => Number.isFinite(v) && v >= 0).sort((a, b) => a - b);
  if (!sorted.length) return null;
  const pos = (sorted.length - 1) * p;
  const lo = Math.floor(pos), hi = Math.ceil(pos);
  return Math.round(sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo));
}
export function extractTokenBreakdown(tokens = {}) {
  const input = validNumber(tokens.prompt_tokens ?? tokens.input_tokens);
  const output = validNumber(tokens.completion_tokens ?? tokens.output_tokens);
  const cacheRead = validNumber(tokens.cached_tokens ?? tokens.cache_read_input_tokens ?? tokens.input_tokens_details?.cached_tokens ?? tokens.prompt_tokens_details?.cached_tokens);
  const cacheWrite = validNumber(tokens.cache_creation_input_tokens ?? tokens.cache_creation_tokens);
  const reasoning = validNumber(tokens.reasoning_tokens ?? tokens.completion_tokens_details?.reasoning_tokens);
  return { input, output, cacheRead, cacheWrite, reasoning };
}
function newGroup(key, type) {
  return { key, type, requests: 0, success: 0, error: 0, pending: 0,
    rateLimited: 0, serverErrors: 0, unauthorized: 0, ttft: [], latency: [],
    tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, reasoning: 0 } };
}
function finishGroup(v) {
  const totals = { input: v.tokens.input, output: v.tokens.output, cacheRead: v.tokens.cacheRead,
    cacheWrite: v.tokens.cacheWrite, reasoning: v.tokens.reasoning };
  return { key: v.key, type: v.type, requests: v.requests, success: v.success,
    error: v.error, pending: v.pending, successRate: v.success + v.error > 0
      ? Number((100 * v.success / (v.success + v.error)).toFixed(1)) : null,
    rateLimited: v.rateLimited, serverErrors: v.serverErrors, unauthorized: v.unauthorized,
    ttft: { p50: percentile(v.ttft, .5), p95: percentile(v.ttft, .95), p99: percentile(v.ttft, .99) },
    latency: { p50: percentile(v.latency, .5), p95: percentile(v.latency, .95), p99: percentile(v.latency, .99) },
    tokens: totals };
}
export function aggregateObservability(rows, { maxGroups = 30 } = {}) {
  const byProvider = new Map(), byModel = new Map(), byAccount = new Map(), groups = new Map();
  let recent = 0;
  for (const row of rows) {
    const provider = String(row?.provider || "unknown").slice(0, 100);
    const model = String(row?.model || "unknown").slice(0, 120);
    const status = ["success", "error", "pending"].includes(row?.status) ? row.status : "error";
    recent++;
    const http = validNumber(row?.trace?.upstreamStatus ?? row?.response?.status);
    const tokens = extractTokenBreakdown(row.tokens);
    const account = accountTag(row.connectionId);
    const buckets = [[byProvider, provider, "provider"], [byModel, provider + "/" + model, "model"]];
    if (account) buckets.push([byAccount, "Account #" + account, "account"]);
    for (const [map, key, type] of buckets) {
      if (!map.has(key)) map.set(key, newGroup(key, type));
      const target = map.get(key);
      target.requests++;
      target[status]++;
      if (http === 429) target.rateLimited++;
      if (http >= 500) target.serverErrors++;
      if (http === 401 || http === 403) target.unauthorized++;
      if (status === "success") {
        const latency = validNumber(row?.latency?.total);
        const ttft = validNumber(row?.latency?.ttft);
        if (latency) target.latency.push(latency);
        if (ttft) target.ttft.push(ttft);
        for (const key of Object.keys(target.tokens)) target.tokens[key] += tokens[key];
      }
    }
    const rg = row.routeGroup || row.trace?.metadata?.routeGroup;
    const parentTraceId = rg?.parentTraceId;
    if (typeof parentTraceId === "string" && /^group_[a-zA-Z0-9-]{12,90}$/.test(parentTraceId)) {
      if (!groups.has(parentTraceId)) groups.set(parentTraceId, {
        parentTraceId, comboName: String(rg.comboName || "").slice(0, 120),
        strategy: String(rg.strategy || "unknown").slice(0, 32), attempts: [],
      });
      const g = groups.get(parentTraceId);
      g.attempts.push({ traceId: row.id, attemptIndex: Number(rg.attemptIndex) || 0,
        provider, model, accountTag: account, status, httpStatus: http || null, totalMs: validNumber(row?.latency?.total),
        timestamp: row.timestamp || null });
    }
  }
  const ranking = map => [...map.values()].map(finishGroup)
    .sort((a, b) => b.requests - a.requests).slice(0, maxGroups);
  const recentGroups = [...groups.values()].map(group => {
    const attempts = group.attempts.sort((a,b) => a.attemptIndex - b.attemptIndex).slice(0, 100);
    return { parentTraceId: group.parentTraceId, comboName: group.comboName,
      strategy: group.strategy, attemptCount: group.attempts.length,
      fallbackCount: Math.max(0, group.attempts.length - 1), attempts,
      latestStatus: attempts.some(a => a.status === "success") ? "success"
        : attempts.some(a => a.status === "pending") ? "pending" : "error" };
  }).sort((a,b) => String(b.attempts.at(-1)?.timestamp || "").localeCompare(String(a.attempts.at(-1)?.timestamp || ""))).slice(0, 30);
  return { sampleCount: recent, providers: ranking(byProvider), models: ranking(byModel),
    accounts: ranking(byAccount),
    groups: recentGroups, coverage: { completeGroups: groups.size, legacyRows: rows.filter(r => !r.routeGroup).length } };
}
