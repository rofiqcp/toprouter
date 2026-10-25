import test from "node:test";
import assert from "node:assert/strict";
import { normalizeModelTestResult, normalizePersistedState } from "../../src/shared/utils/modelTestResult.js";

test("old synthetic HTTP 429 is recognized as LOCAL_COOLDOWN and not upstream", () => {
 const result=normalizeModelTestResult({
   ok:false, status:429, accessed:false, replied:false, latencyMs:100,
   error:"OpenCode free quota cooldown active. Tests are paused to prevent repeated 429 requests."
 });
 assert.equal(result.classification,"LOCAL_COOLDOWN");
 assert.equal(result.source,"toprouter_guard");
 assert.equal(result.status,null);
 assert.equal(result.accessed,false);
 assert.match(result.note,/Not tested upstream/);
});

test("new local cooldown is not treated as HTTP 429 nor a request",()=>{
 const result=normalizeModelTestResult({ok:false,status:null,accessed:false,replied:false,
   source:"toprouter_guard", classification:"LOCAL_COOLDOWN",note:"Not sent to OpenCode"});
 assert.equal(result.status,null);
 assert.equal(result.accessed,false);
 assert.equal(result.classification,"LOCAL_COOLDOWN");
});

test("real HTTP 429 remains RATE_LIMITED with upstream source preserved",()=>{
 const result=normalizeModelTestResult({ok:false,status:429,accessed:true,replied:false,
   error:"FreeUsageLimitError from upstream"});
 assert.equal(result.status,429);
 assert.equal(result.classification,"RATE_LIMITED");
 assert.equal(result.accessed,true);
});

test("null status never becomes HTTP 0 and null latency stays null",()=>{
 const result=normalizeModelTestResult({ok:false,status:null,latencyMs:null});
 assert.equal(result.status,null);
 assert.equal(result.latencyMs,null);
});

test("old batch summaries are repaired without deleting historical results",()=>{
 const state=normalizePersistedState({
   order:["beam-free","flint-40b-free","glm-5.3-flash-free"],
   results:{
    "beam-free":{ok:false,status:429,accessed:true,latencyMs:300,error:"FreeUsageLimitError"},
    "flint-40b-free":{ok:false,status:429,accessed:false,error:"OpenCode free quota cooldown active. Tests are paused to prevent repeated 429 requests."},
    "glm-5.3-flash-free":{ok:false,status:429,accessed:false,error:"OpenCode free quota cooldown active. Tests are paused to prevent repeated 429 requests."},
   },
   summary:{type:"test",total:3,completed:3,passed:0,failed:3,testedAt:"2026-10-25"}
 });
 assert.equal(Object.keys(state.results).length,3);
 assert.equal(state.results["beam-free"].status,429);
 assert.equal(state.results["flint-40b-free"].status,null);
 assert.equal(state.summary.completed,1);
 assert.equal(state.summary.failed,1);
 assert.equal(state.summary.stoppedByRateLimit,true);
});
