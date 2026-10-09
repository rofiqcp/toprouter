/**
 * Isolated API E2E: does not access the production TopRouter database or
 * execute any upstream AI inference. Run against a completed isolated build:
 *
 * NEXT_DIST_DIR=.next-p0-check npm run build
 * node --experimental-default-type=module --import ./src/backend/register.mjs tests/e2e/request-trace-isolated.mjs
 */
import { strict as assert } from "node:assert";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawn } from "node:child_process";
import { createServer } from "node:net";

const root = process.cwd();
const dir = mkdtempSync(join(tmpdir(), "toprouter-p0-isolated-"));
const port = await new Promise((resolvePort, rejectPort) => {
  const socket = createServer();
  socket.once("error", rejectPort);
  socket.listen(0, "127.0.0.1", () => {
    const reserved = socket.address().port;
    socket.close(() => resolvePort(reserved));
  });
});
const base = "http://127.0.0.1:" + port;
let child;
let diagnostics = "";
let tests = 0;
async function expectStatus(path, cookie, expected) {
  const res = await fetch(base + path, {
    headers: cookie ? { Cookie: "auth_token=" + cookie } : {},
    cache: "no-store",
  });
  assert.equal(res.status, expected, path + " returned HTTP " + res.status);
  tests++;
  return res;
}
async function waitUntilHealthy() {
  for (let attempt = 0; attempt < 45; attempt++) {
    if (child.exitCode !== null) throw new Error("Staging Next process exited early: " + child.exitCode);
    try {
      const response = await fetch(base + "/api/health", { signal: AbortSignal.timeout(1300) });
      if (response.ok) return;
    } catch {}
    await new Promise(r => setTimeout(r, 250));
  }
  throw new Error("Isolated Next service failed health check");
}
try {
  Object.assign(process.env, {
    DATA_DIR: dir, POSTGRES_ENABLED: "false", DATABASE_URL: "",
    JWT_SECRET: randomBytes(32).toString("hex"), NODE_ENV: "production",
    ENABLE_TRACE_INSPECTION: "true", ENABLE_REQUEST_LOGS: "true",
    OBSERVABILITY_ENABLED: "true", OBSERVABILITY_BATCH_SIZE: "1",
    OBSERVABILITY_FLUSH_INTERVAL_MS: "250", OBSERVABILITY_MAX_JSON_SIZE: "64",
  });
  const [{ updateSettings }, { saveRequestDetail, getRequestDetailById }, { buildRequestTrace },
         { createDashboardAuthToken }] = await Promise.all([
    import("../../src/lib/db/repos/settingsRepo.js"),
    import("../../src/lib/db/repos/requestDetailsRepo.js"),
    import("../../src/lib/observability/trace.js"),
    import("../../src/lib/auth/dashboardSession.js"),
  ]);
  const bcrypt = (await import("bcryptjs")).default;
  await updateSettings({ requireLogin: true, password: await bcrypt.hash("synthetic-only-p0", 6),
    enableObservability: true });
  const id = "tr_p0_isolated_test";
  const trace = buildRequestTrace({
    clientRawRequest: {
      endpoint: "/v1/chat/completions",
      headers: { authorization: "Bearer sk-proj-aaaaaaaaaaaaaaaaaaaaa" },
      body: { model: "example-model", messages: [{ role: "user", content: "synthetic input" }] },
    },
    normalizedRequest: { model: "example-model", messages: [{ role: "user", content: "synthetic input" }] },
    translatedRequest: { model: "example-provider-model" },
    upstreamRequest: { url: "https://example.invalid/v1", headers: { "x-api-key": "test-only-key" }, body: { model: "example-provider-model" } },
    upstreamResponse: { httpStatus: 200, body: { choices: [{ message: { content: "synthetic output" } }] } },
    finalResponse: { content: "synthetic output" },
    provider: "synthetic", model: "example-provider-model", sourceFormat: "openai",
    targetFormat: "openai", upstreamStatus: 200, streaming: false,
  });
  await saveRequestDetail({
    id, provider: "synthetic", model: "example-provider-model", status: "success",
    request: { body: { messages: [{ role: "user", content: "synthetic input" }] } },
    providerRequest: { model: "example-provider-model" },
    providerResponse: { choices: [{ message: { content: "synthetic output" } }] },
    response: { content: "synthetic output" },
    routeGroup: { parentTraceId: "group_aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", comboName: "test-combo",
      strategy: "fallback", attemptIndex: 1 },
    trace, tokens: { prompt_tokens: 5, completion_tokens: 3 }, latency: { ttft: 11, total: 25 },
  });
  let persisted = null;
  for (let attempt = 0; attempt < 30; attempt++) {
    persisted = await getRequestDetailById(id);
    if (persisted) break;
    await new Promise(r => setTimeout(r, 130));
  }
  assert.ok(persisted, "Sanitized diagnostic not persisted in isolated SQLite");
  assert.equal(persisted.trace.stages.length, 6);
  assert.equal(persisted.trace.stages[0].data.headers.authorization, "[REDACTED]");
  tests++;

  const token = await createDashboardAuthToken();
  const ssoToken = await createDashboardAuthToken({ oidc: true, oidcEmail: "unauthorized@example.invalid" });

  child = spawn(process.execPath, [
    resolve(root, "node_modules/next/dist/bin/next"), "start", "-H", "127.0.0.1", "-p", String(port),
  ], {
    cwd: root, env: { ...process.env, NEXT_DIST_DIR: process.env.NEXT_DIST_DIR || ".next-p0-check" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  for (const stream of [child.stdout, child.stderr]) {
    stream.on("data", data => { diagnostics = (diagnostics + String(data)).slice(-4000); });
  }
  await waitUntilHealthy();
  await expectStatus("/api/usage/request-details/" + id, null, 401);
  await expectStatus("/api/usage/request-details", null, 401);
  await expectStatus("/api/usage/request-group/group_aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", null, 401);
  await expectStatus("/api/usage/request-details/" + id, ssoToken, 403);

  const list = await expectStatus("/api/usage/request-details?pageSize=5", token, 200);
  const listBody = await list.json();
  const row = listBody.details.find(item => item.id === id);
  assert.ok(row);
  assert.equal(row.request.redacted, true);
  assert.equal(row.trace.stages, undefined);
  assert.equal(row.trace.capturedStages.length, 6);
  assert.equal(JSON.stringify(row).includes("synthetic input"), false);
  tests++;

  const detail = await expectStatus("/api/usage/request-details/" + id, token, 200);
  assert.match(detail.headers.get("cache-control"), /no-store/);
  const info = await detail.json();
  assert.equal(info.detail.trace.stages.length, 6);
  assert.equal(info.detail.trace.stages[0].data.body.messages[0].content, "synthetic input");
  assert.equal(info.detail.trace.stages[5].data.content, "synthetic output");
  assert.equal(JSON.stringify(info).includes("sk-proj-aaaaaaaaa"), false);
  tests++;
  if (/p[12]/.test(process.env.NEXT_DIST_DIR || "")) {
    const groupPath = "/api/usage/request-group/group_aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    await expectStatus(groupPath, null, 401);
    await expectStatus(groupPath, ssoToken, 403);
    const groupResponse = await expectStatus(groupPath, token, 200);
    const groupData = await groupResponse.json();
    assert.equal(groupData.attempts.length, 1);
    assert.equal(groupData.attempts[0].id, id);
    assert.ok(!JSON.stringify(groupData).includes("synthetic input"));
    assert.ok(!JSON.stringify(groupData).includes("synthetic output"));
    tests++;
    await expectStatus("/api/usage/performance?hours=24", null, 401);
    const metrics = await expectStatus("/api/usage/performance?hours=24", token, 200);
    assert.match(metrics.headers.get("cache-control"), /no-store/);
    const stats = await metrics.json();
    assert.ok(stats.providers.some(p => p.key === "synthetic" && p.success === 1));
    assert.ok(stats.groups.some(g => g.comboName === "test-combo" && g.attemptCount === 1));
    assert.ok(!JSON.stringify(stats).includes("synthetic input"));
    assert.ok(!JSON.stringify(stats).includes("synthetic output"));
    tests++;
    const csv = await expectStatus("/api/usage/performance?hours=24&format=csv", token, 200);
    assert.match(csv.headers.get("content-type"), /text\/csv/);
    const csvText = await csv.text();
    assert.match(csvText, /synthetic/);
    assert.ok(!csvText.includes("synthetic input"));
    assert.ok(!csvText.includes("synthetic output"));
    assert.ok(!csvText.includes("sk-proj-"));
    tests++;
    await expectStatus("/api/usage/performance?hours=24&format=csv", null, 401);
  }
  if ((process.env.NEXT_DIST_DIR || "").includes("p2")) {
    const anonymous = await fetch(base + "/api/keys", { cache: "no-store" });
    assert.equal(anonymous.status, 401);
    tests++;
    const created = await fetch(base + "/api/keys", {
      method: "POST", cache: "no-store",
      headers: { Cookie: "auth_token=" + token, "Content-Type": "application/json" },
      body: JSON.stringify({ name: "P2 isolated browser key" }),
    });
    assert.equal(created.status, 201);
    const newKey = await created.json();
    assert.match(newKey.key, /^sk-tr-[a-zA-Z0-9_-]{43}$/);
    tests++;
    const keyListRes = await fetch(base + "/api/keys", { headers: {Cookie: "auth_token=" + token}, cache: "no-store" });
    assert.equal(keyListRes.status, 200);
    const keyList = await keyListRes.json();
    const record = keyList.keys.find(k => k.id === newKey.id);
    assert.equal(record.key, null);
    assert.equal(record.legacy, false);
    assert.ok(!JSON.stringify(keyList).includes(newKey.key));
    tests++;
    const rotated = await fetch(base + "/api/keys/" + encodeURIComponent(newKey.id) + "?action=rotate", {
      method: "POST", headers: { Cookie: "auth_token=" + token }, cache: "no-store",
    });
    assert.equal(rotated.status, 200);
    const rotatedData = await rotated.json();
    assert.match(rotatedData.key, /^sk-tr-[a-zA-Z0-9_-]{43}$/);
    assert.notEqual(rotatedData.key, newKey.key);
    tests++;
  }
  console.log("P2_ISOLATED_E2E_PASS checks=" + tests + " / " + tests);
} catch (error) {
  console.error("P1_ISOLATED_E2E_FAILED", error?.message || error, diagnostics.slice(-900));
  process.exitCode = 1;
} finally {
  if (child && child.exitCode === null) {
    child.kill("SIGTERM");
    await Promise.race([
      new Promise(r => child.once("exit", r)),
      new Promise(r => setTimeout(r, 1500)),
    ]);
    if (child.exitCode === null) child.kill("SIGKILL");
  }
  rmSync(dir, { recursive: true, force: true });
}
