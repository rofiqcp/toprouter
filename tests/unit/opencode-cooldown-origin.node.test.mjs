import test from "node:test";
import assert from "node:assert/strict";
import { isSyntheticCooldownResult, normalizeModelTestResult, normalizePersistedState } from "../../src/shared/utils/modelTestResult.js";

test("historical TopRouter cooldown is discarded, never presented as a model result", () => {
  const old = { ok:false, status:null, classification:"LOCAL_COOLDOWN",
    source:"toprouter_guard", note:"Not sent to OpenCode" };
  assert.equal(isSyntheticCooldownResult(old), true);
  const state=normalizePersistedState({order:["inkling-2-small-free"],results:{"inkling-2-small-free":old}});
  assert.deepEqual(state.results,{});
});
test("real upstream 429 is preserved and remains attributable to its model", () => {
  const result=normalizeModelTestResult({ok:false,status:429,accessed:true,replied:false,error:"Free usage limit reached"});
  assert.equal(result.classification,"RATE_LIMITED");
  assert.equal(result.status,429);
  assert.equal(result.accessed,true);
  assert.equal(isSyntheticCooldownResult(result),false);
});
test("old batch summary is removed without losing real requests", () => {
  const state=normalizePersistedState({
    order:["iceman-free","inkling-2-small-free"],
    results:{
      "iceman-free":{ok:false,status:429,accessed:true,error:"Upstream HTTP 429"},
      "inkling-2-small-free":{ok:false,classification:"LOCAL_COOLDOWN",source:"toprouter_guard"}
    },
    summary:{type:"test",total:2,completed:1,stoppedByRateLimit:true}
  });
  assert.deepEqual(Object.keys(state.results),["iceman-free"]);
  assert.equal(state.summary,null);
});
test("empty status and empty latency stay null", () => {
  const result=normalizeModelTestResult({ok:false,status:null,latencyMs:null});
  assert.equal(result.status,null);
  assert.equal(result.latencyMs,null);
});
