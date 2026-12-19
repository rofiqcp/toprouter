/** Isolated P1 group repository regression; NEVER uses the production DB. */
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const dir = mkdtempSync(join(tmpdir(), "toprouter-p1-group-"));
// PostgreSQL only (TR-01): refuse to run unless pointed at a `_test` database and an isolated tr_test_* schema.
const testUrl = process.env.DATABASE_URL ? new URL(process.env.DATABASE_URL) : null;
if (!testUrl || !testUrl.pathname.endsWith("_test") || !/search_path=tr_test_/.test(testUrl.searchParams.get("options") || "")) {
  throw Error("Isolated PostgreSQL test schema required");
}
Object.assign(process.env, {
  DATA_DIR: dir,
  ENABLE_REQUEST_LOGS: "true", ENABLE_TRACE_INSPECTION: "true",
  OBSERVABILITY_BATCH_SIZE: "1", OBSERVABILITY_FLUSH_INTERVAL_MS: "100",
});
const { saveRequestDetail, getRequestGroupAttempts, getRequestDetailById } =
  await import("../../src/lib/db/repos/requestDetailsRepo.js");
const group = "group_aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
test("parent group filters exact UUID and exposes no private payloads", async () => {
  try {
    for (const [index, status, provider] of [[2, "success", "provider-two"], [1, "error", "provider-one"]]) {
      await saveRequestDetail({
        id: "tr_test_" + index, provider, model: "model",
        routeGroup: { parentTraceId: group, comboName: "demo", strategy: "fallback", attemptIndex: index },
        status, timestamp: "2026-10-09T00:00:00.000Z",
        request: { messages: [{ role: "user", content: "PRIVATE PROMPT SHOULD NOT LEAK" }] },
        response: { message: "PRIVATE ANSWER SHOULD NOT LEAK" },
        latency: { total: index * 20, ttft: index * 2 },
      });
    }
    for (let k = 0; k < 40; k++) {
      if (await getRequestDetailById("tr_test_1")) break;
      await new Promise(resolve => setTimeout(resolve, 80));
    }
    const result = await getRequestGroupAttempts(group);
    assert.deepEqual(result.attempts.map(r => r.id), ["tr_test_1", "tr_test_2"]);
    assert.deepEqual(result.attempts.map(r => r.status), ["error", "success"]);
    assert.equal(result.attempts[0].totalMs, 20);
    assert.equal(JSON.stringify(result).includes("PRIVATE PROMPT"), false);
    assert.equal(JSON.stringify(result).includes("PRIVATE ANSWER"), false);
    assert.equal((await getRequestGroupAttempts("group_invalid")).attempts.length, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
