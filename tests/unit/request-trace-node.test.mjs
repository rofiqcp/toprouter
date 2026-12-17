import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import pg from "pg";
import { redactTracePayload, buildRequestTrace, traceSummary } from "../../src/lib/observability/trace.js";

test("recursive token and header redaction does not mutate input", () => {
  const original = {
    headers: { authorization: "Bearer test-secret-with-length-123456", "x-api-key": "top-secret",
      cookie: "session=abc", "x-client-id": "safe-client" },
    credentials: { accessToken: "sensitive", password: "secret" },
    messages: [{ role: "user", content: "hi sk-proj-aaaaaaaaaaaaaaaaaaaaa" }],
  };
  const out = redactTracePayload(original);
  assert.equal(out.headers.authorization, "[REDACTED]");
  assert.equal(out.headers["x-api-key"], "[REDACTED]");
  assert.equal(out.headers.cookie, "[REDACTED]");
  assert.equal(out.headers["x-client-id"], "safe-client");
  assert.equal(redactTracePayload({ "x-auth-token": "sensitive" })["x-auth-token"], "[REDACTED]");
  assert.equal(redactTracePayload("https://provider.test/v1?api_key=very-secret&model=x").includes("very-secret"), false);
  assert.equal(out.credentials, "[REDACTED]");
  assert.equal(out.messages[0].content.includes("sk-proj-"), false);
  assert.equal(original.headers["x-api-key"], "top-secret");
});

test("all lifecycle stages are ordered, with missing stages explicitly unavailable", () => {
  const input = { endpoint: "/v1/chat/completions", body: { model: "alias", messages: [{ role: "user", content: "hello" }] } };
  const trace = buildRequestTrace({
    clientRawRequest: input,
    normalizedRequest: { model: "alias" },
    translatedRequest: { model: "provider/model" },
    upstreamRequest: { model: "provider/model", stream: true },
    upstreamResponse: { type: "raw SSE preview", chunks: 2, preview: "data: test" },
    finalResponse: { content: "world" },
    sourceFormat: "openai", targetFormat: "claude", provider: "demo",
    model: "m", streaming: true, upstreamStatus: 200,
  });
  assert.deepEqual(trace.stages.map(s => s.key), ["client","normalized","translated","upstream","provider_response","client_response"]);
  assert.equal(trace.stages.filter(s => s.captured).length, 6);
  assert.equal(trace.stages[0].data.body.model, "alias");
  assert.equal(trace.stages[4].data.chunks, 2);
  assert.equal(traceSummary(trace).streaming, true);
  const partial = buildRequestTrace({ normalizedRequest: { model: "demo" } });
  assert.equal(partial.stages[0].captured, false);
  assert.equal(partial.stages[1].captured, true);
  assert.equal(partial.stages[4].data, null);
});

test("recursive / oversized / circular structures do not explode logs", () => {
  const cyclic = {}; cyclic.self = cyclic;
  assert.equal(redactTracePayload(cyclic).self, "[CIRCULAR]");
  const list = Array(220).fill("x");
  assert.equal(redactTracePayload(list).length, 201);
  assert.equal(redactTracePayload("x".repeat(70000)).endsWith("[TRUNCATED]"), true);
});


test("requestDetails SQL never regresses a completed/failed stream to pending", async () => {
  const source = readFileSync(new URL("../../src/lib/db/repos/requestDetailsRepo.js", import.meta.url), "utf8");
  const sql = source.match(/"(INSERT INTO requestdetails\([^"\n]+)"/)?.[1];
  assert.ok(sql?.includes("WHERE (excluded.status"), "Terminal status guard missing");
  const url=new URL(process.env.DATABASE_URL);
  assert.ok(url.pathname.endsWith("_test"),"Dedicated PostgreSQL test DB required");
  const pool=new pg.Pool({connectionString:url.href,max:1});
  const db=await pool.connect();
  try {
    await db.query("CREATE TEMP TABLE requestdetails(id TEXT PRIMARY KEY, timestamp TEXT, provider TEXT, model TEXT, connectionId TEXT, status TEXT, data TEXT)");
    const update=status=>db.query(sql,["trace-1","2026-10-08T00:00:00Z","test","m","acc",status,"{}"]);
    const current=async()=> (await db.query("SELECT status FROM requestdetails WHERE id = 'trace-1'")).rows[0].status;
    await update("pending");await update("success");await update("pending");
    assert.equal(await current(),"success");
    await update("error");await update("pending");
    assert.equal(await current(),"error");
  }finally{db.release();await pool.end();}

});

test("trace summary never exposes payload contents on list API", () => {
  const t = buildRequestTrace({
    clientRawRequest: { body: { messages: [{ role: "user", content: "private_prompt_do_not_share" }] } },
    finalResponse: { content: "private_completion_do_not_share" },
  });
  const listSafe = JSON.stringify(traceSummary(t));
  assert.equal(listSafe.includes("private_prompt_do_not_share"), false);
  assert.equal(listSafe.includes("private_completion_do_not_share"), false);
  assert.equal(traceSummary(t).capturedStages.length, 2);
});
