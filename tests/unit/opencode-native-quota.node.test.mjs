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

test("disabled bridge does not invent a quota or upstream result", async () => {
  assert.deepEqual(await getOpenCodeNativeStatus({url:""}),{
    enabled:false, connected:false, freeQuotaLimited:false, retryAfterMs:0, retryAt:null,
  });
});

test("bridge free quota state preserves upstream reset estimate", async () => {
  const state=await getOpenCodeNativeStatus({
    url:"http://127.0.0.1:24191",
    fetchImpl:async ()=>({ok:true,json:async ()=>({
      bridge:true,version:"v2",officialOpenCodeReady:true,
      freeQuotaLimited:true,retryAfterMs:54000000
    })})
  });
  assert.equal(state.enabled,true);
  assert.equal(state.connected,true);
  assert.equal(state.ready,true);
  assert.equal(state.freeQuotaLimited,true);
  assert.equal(state.retryAfterMs,54000000);
  assert.ok(new Date(state.retryAt).getTime()>Date.now());
});

test("ready bridge with available quota has no inferred CALLABLE models", async () => {
  const state=await getOpenCodeNativeStatus({
    url:"http://127.0.0.1:24191",
    fetchImpl:async ()=>({ok:true,json:async ()=>({
      bridge:true,version:"v2",officialOpenCodeReady:true,freeQuotaLimited:false,retryAfterMs:0
    })})
  });
  assert.equal(state.freeQuotaLimited,false);
  assert.equal(state.retryAt,null);
  assert.equal(Object.hasOwn(state,"callable"),false);
});

test("offline bridge fails closed without suggesting quota exhausted", async () => {
  const state=await getOpenCodeNativeStatus({
    url:"http://127.0.0.1:24191",fetchImpl:async()=>{throw new Error("ECONNREFUSED");}
  });
  assert.equal(state.enabled,true);
  assert.equal(state.connected,false);
  assert.equal(state.ready,false);
  assert.equal(state.freeQuotaLimited,false);
});

test("rejects unexpected service identity",async()=>{
  const state=await getOpenCodeNativeStatus({
    url:"http://127.0.0.1:24191",
    fetchImpl:async()=>({ok:true,json:async()=>({bridge:false,version:"v2"})})
  });
  assert.equal(state.connected,false);
});
