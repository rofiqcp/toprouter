import { resultRows } from "../../../../lib/db/queryResults.js";
import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { getDashboardAuthSession } from "@/lib/auth/dashboardSession";
import { getSettings } from "@/lib/localDb";
import { getDatabase } from "@/lib/db/driver";
import { aggregateObservability } from "@/lib/observability/performance";
import { getPricingForModel } from "@/lib/db/repos/pricingRepo";

export const dynamic = "force-dynamic";
const HEADERS = { "Cache-Control": "private, no-store, max-age=0" };
const metricCache = new Map();
const CACHE_TTL = 12000;
function metricsResponse(payload, csv = false) {
  if (!csv) return NextResponse.json(payload, { headers: HEADERS });
  const escape = value => {
    let text = value == null ? "" : String(value);
    // Prevent formula injection when an operator opens the export in Excel.
    if (/^[=+@\-\t\r]/.test(text)) text = "'" + text;
    return '"' + text.replaceAll('"', '""') + '"';
  };
  const columns = ["type", "key", "requests", "success", "error", "pending",
    "successRate", "http429", "http5xx", "p50ms", "p95ms", "p99ms",
    "ttftP95ms", "inputTokens", "cacheReadTokens", "outputTokens", "estimatedCostUsd"];
  const output = [columns.join(",")];
  for (const row of [...payload.providers, ...payload.models, ...payload.accounts]) {
    const values = [row.type, row.key, row.requests, row.success, row.error,
      row.pending, row.successRate, row.rateLimited, row.serverErrors,
      row.latency?.p50, row.latency?.p95, row.latency?.p99, row.ttft?.p95,
      row.tokens?.input, row.tokens?.cacheRead, row.tokens?.output,
      row.estimatedCostUsd];
    output.push(values.map(escape).join(","));
  }
  return new Response(output.join("\n") + "\n", { headers: {
    ...HEADERS, "Content-Type": "text/csv; charset=utf-8",
    "Content-Disposition": 'attachment; filename="toprouter-performance.csv"',
    "X-Content-Type-Options": "nosniff",
  } });
}
const bounded = (v, lo, hi, fallback) => {
  const n = Number(v);
  return Number.isInteger(n) && n >= lo && n <= hi ? n : fallback;
};
async function pricingForGroups(groups) {
  return Promise.all(groups.map(async group => {
    if (group.type !== "model") return group;
    const index = group.key.indexOf("/");
    if (index < 0) return group;
    const provider = group.key.slice(0, index);
    const model = group.key.slice(index + 1);
    try {
      const rates = await getPricingForModel(provider, model);
      if (!rates || !Number.isFinite(Number(rates.input)) || !Number.isFinite(Number(rates.output))) return { ...group, estimatedCostUsd: null };
      const t = group.tokens;
      const input = Math.max(0, t.input - t.cacheRead);
      const cachedPrice = rates.cached == null ? rates.input : rates.cached;
      // Only rate the prompt+completion fields we observed; cache-write rate
      // is provider-specific and excluded unless a dedicated price exists.
      const estimatedCostUsd = (input * Number(rates.input) + t.cacheRead * Number(cachedPrice)
        + t.output * Number(rates.output)
        + (rates.cache_creation != null ? t.cacheWrite * Number(rates.cache_creation) : 0)) / 1e6;
      return { ...group, estimatedCostUsd: Number(estimatedCostUsd.toFixed(6)), priceSource: "configured_model_rates",
        costCoverage: "estimated_success_requests_only" };
    } catch { return { ...group, estimatedCostUsd: null }; }
  }));
}

export async function GET(request) {
  try {
    const settings = await getSettings();
    if (settings.requireLogin === false) return NextResponse.json({ error: "Enable dashboard login for performance analytics" }, { status: 403, headers: HEADERS });
    const jar = await cookies();
    const auth = await getDashboardAuthSession(jar.get("auth_token")?.value);
    if (!auth?.authenticated) return NextResponse.json({ error: "Login required" }, { status: 401, headers: HEADERS });
    const url = new URL(request.url);
    const hours = bounded(url.searchParams.get("hours"), 1, 24 * 30, 24);
    const sampleLimit = bounded(url.searchParams.get("limit"), 100, 2000, 500);
    const exportCsv = url.searchParams.get("format") === "csv";
    const cacheKey = hours + ":" + sampleLimit;
    const cached = metricCache.get(cacheKey);
    if (cached && Date.now() - cached.at < CACHE_TTL) {
      return metricsResponse(cached.payload, exportCsv);
    }
    const cutoff = new Date(Date.now() - hours * 3600 * 1000).toISOString();
    const db = await getDatabase();
    const records = await db.query(
      "SELECT data FROM requestdetails WHERE timestamp >= $1 ORDER BY timestamp DESC LIMIT $2",
      [cutoff, sampleLimit]
    ).then(resultRows);
    const rows = records.map(record => {
      try { return typeof record.data === "string" ? JSON.parse(record.data) : (record.data || {}); } catch { return {}; }
    });
    const result = aggregateObservability(rows);
    const models = await pricingForGroups(result.models);
    const payload = { ...result, models, hours, sampleLimit,
      sampled: rows.length === sampleLimit, generatedAt: new Date().toISOString(),
      note: "Metrics use retained diagnostic samples, not all provider traffic. Cost is an estimate based on configured model prices; it excludes missing rates, failed attempts and unknown media/tool costs." };
    if (metricCache.size >= 10) metricCache.clear();
    metricCache.set(cacheKey, { at: Date.now(), payload });
    return metricsResponse(payload, exportCsv);
  } catch (error) {
    console.error("[P1 performance API]", error?.message || error);
    return NextResponse.json({ error: "Unable to calculate performance analytics" }, { status: 500, headers: HEADERS });
  }
}
