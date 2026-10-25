import test from "node:test";
import assert from "node:assert/strict";
import { getOpenCodeFreeCatalog, normalizeOpenCodeFreeCatalog, resetOpenCodeCatalogForTests } from "../../open-sse/services/opencodeFreeCatalog.js";
import { openCodeProbeCooldown, recordOpenCodeProbeResult, classifyOpenCodeProbeResult, resetOpenCodeProbeGuardForTests } from "../../open-sse/services/opencodeProbeGuard.js";

const catalogPayload = { data: [
  { id: "mimo-v2.6-flash-free" }, { id: "jev-1.13-free" },
  { id: "mimo-v2.5-free" }, { id: "some-paid-model" },
  { id: "mimo-v2.6-flash-free" }, { id: "incorrect space-free" }, { id: null },
] };
function response(data = catalogPayload, status = 200) {
  return { ok: status === 200, status, json: async () => data };
}
test("live catalog filters paid/duplicates/invalid IDs and classifies System One", () => {
  const m = normalizeOpenCodeFreeCatalog(catalogPayload);
  assert.equal(m.length, 3);
  assert.equal(m.find((x) => x.id === "jev-1.13-free")?.kind, "systemone");
  assert.equal(m.find((x) => x.id === "mimo-v2.6-flash-free")?.catalogStatus, "LISTED");
});
test("cached catalog avoids duplicate requests and is not automatically callable", async () => {
  resetOpenCodeCatalogForTests();
  let requests = 0;
  const fetchImpl = async () => { requests++; return response(); };
  const [a,b] = await Promise.all([getOpenCodeFreeCatalog({fetchImpl}),getOpenCodeFreeCatalog({fetchImpl})]);
  assert.equal(requests,1);
  assert.equal(a.stale,false);
  assert.deepEqual(a.models,b.models);
  await getOpenCodeFreeCatalog({fetchImpl});
  assert.equal(requests,1);
});
test("stale on outage is explicitly labeled (not a successful live verification)", async () => {
  resetOpenCodeCatalogForTests();
  const first = await getOpenCodeFreeCatalog({fetchImpl:async()=>response(),clock:()=>100000});
  assert.equal(first.stale,false);
  const fallback = await getOpenCodeFreeCatalog({fetchImpl:async()=>{throw Error("offline")},force:true,clock:()=>100500});
  assert.equal(fallback.stale,true);
  assert.match(fallback.warning,/unverified/);
});
test("empty catalog is not mistaken for zero active models", async () => {
  resetOpenCodeCatalogForTests();
  await assert.rejects(getOpenCodeFreeCatalog({fetchImpl:async()=>response({data:[]})}),/free model IDs/);
});
test("HTTP429 enforces guard; deprecation and unavailable have separate states", () => {
  resetOpenCodeProbeGuardForTests();
  assert.equal(openCodeProbeCooldown(()=>1000000).blocked,false);
  recordOpenCodeProbeResult({status:429},()=>1000000);
  assert.equal(openCodeProbeCooldown(()=>1000001).blocked,true);
  assert.equal(openCodeProbeCooldown(()=>1000000+15*60*1000).blocked,false);
  assert.equal(classifyOpenCodeProbeResult({status:410}),"DEPRECATED");
  assert.equal(classifyOpenCodeProbeResult({status:400,error:"Upstream request failed: Model is unavailable."}),"UNAVAILABLE");
  assert.equal(classifyOpenCodeProbeResult({status:400,error:"unknown argument"}),"INVALID_PAYLOAD");
  assert.equal(classifyOpenCodeProbeResult({status:429}),"RATE_LIMITED");
  assert.equal(classifyOpenCodeProbeResult({ok:true,status:200}),"CALLABLE");
  resetOpenCodeProbeGuardForTests();
});
