import test from "node:test";
import assert from "node:assert/strict";
import { nativeStatusBase, getOpenCodeNativeStatus } from "../../open-sse/services/opencodeNativeStatus.js";

test("validates loopback-only local OpenCode native bridge", () => {
  assert.equal(nativeStatusBase("http://127.0.0.1:24191"),"http://127.0.0.1:24191");
  for (const invalid of [
    "http://evil.example:24191", "https://127.0.0.1:24191",
    "http://127.0.0.1:24191/api", "http://127.0.0.1:24191/?secret=1",
    "http://localhost:24191", "http://user:pass@127.0.0.1:24191"
  ]) assert.throws(()=>nativeStatusBase(invalid));
});

test("disabled bridge does not synthesize an upstream quota", async () => {
  assert.deepEqual(await getOpenCodeNativeStatus({url:""}),{
    enabled:false, connected:false, ready:false,
  });
});
test("online bridge reports connectivity, not an account-wide model limit", async () => {
  const state=await getOpenCodeNativeStatus({
    url:"http://127.0.0.1:24191",
    fetchImpl:async ()=>({ok:true,json:async ()=>({
      bridge:true,version:"v2",officialOpenCodeReady:true,
    })})
  });
  assert.deepEqual(state,{enabled:true,connected:true,ready:true});
  assert.equal(Object.hasOwn(state,"freeQuotaLimited"),false);
});
test("offline bridge fails closed without invented cooldown", async () => {
  const state=await getOpenCodeNativeStatus({
    url:"http://127.0.0.1:24191",fetchImpl:async()=>{throw new Error("ECONNREFUSED");}
  });
  assert.equal(state.connected,false);
  assert.equal(state.ready,false);
  assert.equal(Object.hasOwn(state,"retryAfterMs"),false);
});
test("rejects unexpected bridge identity",async()=>{
  const state=await getOpenCodeNativeStatus({
    url:"http://127.0.0.1:24191",
    fetchImpl:async()=>({ok:true,json:async()=>({bridge:false,version:"v2"})})
  });
  assert.equal(state.connected,false);
});
