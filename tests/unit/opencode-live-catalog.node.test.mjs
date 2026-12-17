import test from "node:test";
import assert from "node:assert/strict";
import { getOpenCodeFreeCatalog, parseLocalOpenCodeFreeModels, resetOpenCodeCatalogForTests } from "../../open-sse/services/opencodeFreeCatalog.js";
import { classifyOpenCodeProbeResult } from "../../open-sse/services/opencodeProbeGuard.js";

const cliOutput = [
  "opencode/iceman-free", "opencode/inkling-2-small-free",
  "opencode/longcat-2.5-free", "opencode/flint-40b-free",
  "opencode/minimax-m3.1-flash-free", "opencode/deepseek-v4.1-flash-free",
  "opencode/nemotron-3.5-super-vl-free", "opencode/beam-free",
  "opencode/mimo-v2.6-flash-free", "opencode/glm-5.3-flash-free",
  "opencode/nemotron-3.5-lightning-free", "opencode/big-pickle",
].join("\n");
test("local OpenCode CLI exposes twelve free models in the fixture", () => {
  const models = parseLocalOpenCodeFreeModels(cliOutput + "\nopencode/claude-opus-5-5\nopencode/big-pickle");
  assert.equal(models.length, 12);
  assert.ok(models.every((model) => model.isFree && model.kind === "llm"));
  assert.ok(models.some((model) => model.id === "big-pickle"));
  assert.ok(!models.some((model) => model.id === "claude-opus-5-5"));
});
test("local CLI catalog caches concurrent requests without faking inference", async () => {
  resetOpenCodeCatalogForTests();
  let calls = 0;
  const execImpl = async () => { calls++; return { stdout: cliOutput }; };
  const [a,b] = await Promise.all([getOpenCodeFreeCatalog({execImpl}),getOpenCodeFreeCatalog({execImpl})]);
  assert.equal(calls,1);
  assert.equal(a.source, "opencode-local-cli");
  assert.equal(a.models.length,12);
  assert.deepEqual(a.models,b.models);
  await getOpenCodeFreeCatalog({execImpl});
  assert.equal(calls,1);
});
test("local catalog stale error is labeled and does not claim verified inference", async () => {
  resetOpenCodeCatalogForTests();
  await getOpenCodeFreeCatalog({execImpl: async()=>({stdout:cliOutput}),clock:()=>100000});
  const stale = await getOpenCodeFreeCatalog({execImpl:async()=>{throw Error("offline")},force:true,clock:()=>100500});
  assert.equal(stale.stale,true);
  assert.match(stale.warning,/unavailable/);
});
test("no approved models never masquerades as a successful catalog", async () => {
  resetOpenCodeCatalogForTests();
  await assert.rejects(
    getOpenCodeFreeCatalog({execImpl:async()=>({stdout:"opencode/gpt-5.5"})}),
    /approved free models/
  );
});
test("HTTP 429 is classified per model without any shared cooldown", () => {
  assert.equal(classifyOpenCodeProbeResult({status:410}),"DEPRECATED");
  assert.equal(classifyOpenCodeProbeResult({status:400,error:"Upstream request failed: Model is unavailable."}),"UNAVAILABLE");
  assert.equal(classifyOpenCodeProbeResult({status:400,error:"unknown argument"}),"INVALID_PAYLOAD");
  assert.equal(classifyOpenCodeProbeResult({status:429}),"RATE_LIMITED");
  assert.equal(classifyOpenCodeProbeResult({ok:true,status:200}),"CALLABLE");
});

test("new free CLI models are discovered dynamically without importing paid or foreign models", () => {
  const models = parseLocalOpenCodeFreeModels("opencode/flint-v1.1-free\nopencode/hy4-flash-free\nopencode/brand-new-free\nother/foreign-free\nopencode/paid-model\nbare-free\nopencode/big-pickle\nopencode/big-pickle\nopencode/../bad-free");
  assert.deepEqual(models.map(m=>m.id), ["flint-v1.1-free", "hy4-flash-free", "brand-new-free", "big-pickle"]);
});
