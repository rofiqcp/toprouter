import test from "node:test";
import assert from "node:assert/strict";
import { aggregateObservability, percentile, extractTokenBreakdown } from "../../src/lib/observability/performance.js";

test("P50/P95/P99 use sorted sample interpolation, excluding invalid numbers", () => {
  assert.equal(percentile([100, 200, 300, 400, 500], .5), 300);
  assert.equal(percentile([100, 200, 300, 400, 500], .95), 480);
  assert.equal(percentile([100, 200, 300, 400, 500], .99), 496);
  assert.equal(percentile([], .99), null);
  assert.equal(percentile([NaN, -1, 80], .95), 80);
});

test("cache and reasoning tokens stay separated from canonical inputs", () => {
  assert.deepEqual(extractTokenBreakdown({
    prompt_tokens: 400, completion_tokens: 35, cached_tokens: 120,
    cache_creation_input_tokens: 7, reasoning_tokens: 11,
  }), { input: 400, output: 35, cacheRead: 120, cacheWrite: 7, reasoning: 11 });
});

test("linked fallback attempts are ordered and expose no prompt content", () => {
  const parentTraceId = "group_" + "a".repeat(32);
  const rows = [
    { id: "trace-final", status: "success", provider: "other", model: "m2",
      latency: { total: 240, ttft: 100 }, tokens: { prompt_tokens: 12, completion_tokens: 9 },
      routeGroup: { parentTraceId, attemptIndex: 2, comboName: "combo", strategy: "fallback" },
      trace: { upstreamStatus: 200 },
      timestamp: "2026-10-08T09:00:02Z", request: { body: "never_export_this_prompt" },
    },
    { id: "trace-first", status: "error", provider: "demo", model: "m1",
      latency: { total: 130, ttft: 0 }, trace: { upstreamStatus: 429 },
      routeGroup: { parentTraceId, attemptIndex: 1, comboName: "combo", strategy: "fallback" },
      timestamp: "2026-10-08T09:00:01Z", request: { body: "never_export_this_prompt" },
    },
  ];
  const result = aggregateObservability(rows);
  assert.equal(result.sampleCount, 2);
  assert.equal(result.coverage.completeGroups, 1);
  assert.deepEqual(result.groups[0].attempts.map(a => a.traceId), ["trace-first", "trace-final"]);
  assert.equal(result.groups[0].fallbackCount, 1);
  assert.equal(result.groups[0].latestStatus, "success");
  assert.equal(result.providers.find(p => p.key === "demo").rateLimited, 1);
  assert.equal(result.providers.find(p => p.key === "other").successRate, 100);
  assert.equal(result.models.find(p => p.key === "other/m2").tokens.output, 9);
  assert.equal(JSON.stringify(result).includes("never_export_this_prompt"), false);
});

test("legacy details and pending rows are counted without pretending success", () => {
  const out = aggregateObservability([
    { id: "old", provider: "p", model: "m", status: "pending", latency: { total: 800 } },
    { id: "err", provider: "p", model: "m", status: "error", trace: { upstreamStatus: 503 } },
  ]);
  assert.equal(out.providers[0].successRate, 0);
  assert.equal(out.providers[0].pending, 1);
  assert.equal(out.providers[0].serverErrors, 1);
  assert.equal(out.providers[0].latency.p95, null);
  assert.equal(out.coverage.legacyRows, 2);
});
