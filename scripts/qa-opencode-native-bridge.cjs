#!/usr/bin/env node
// Local-only smoke audit. Never sends inference when upstream quota is exhausted.
"use strict";
const fs=require("node:fs");
const assert=require("node:assert/strict");
const crypto=require("node:crypto");
const url="http://127.0.0.1:24191";
const p="/home/sirobo/.config/opencode/toprouter-native-bridge-secret.json";
(async()=>{
 const st=fs.statSync(p);
 assert.equal(st.mode & 0o077,0,"private bridge secret must not be readable by other users");
 const cfg=JSON.parse(fs.readFileSync(p,"utf8"));
 const h=await fetch(url+"/healthz",{signal:AbortSignal.timeout(5000)});
 assert.equal(h.status,200,"bridge must be healthy");
 const info=await h.json();
 assert.equal(info.bridge,true);
 assert.equal(info.officialOpenCodeReady,true);
 const unauthorized=await fetch(url+"/zen/v1/chat/completions",{method:"POST",headers:{"Content-Type":"application/json"},body:"{}"});
 assert.equal(unauthorized.status,401,"bridge must not accept unauthenticated requests");
 const bad=await fetch(url+"/zen/v1/chat/completions",{method:"POST",headers:{Authorization:"Bearer "+crypto.randomBytes(20).toString("hex"),"Content-Type":"application/json"},body:"{}"});
 assert.equal(bad.status,401);
 if (info.freeQuotaLimited) {
  const limited=await fetch(url+"/zen/v1/chat/completions",{
   method:"POST",headers:{Authorization:"Bearer "+cfg.bridgeToken,"Content-Type":"application/json"},
   body:JSON.stringify({model:"glm-5.3-flash-free",messages:[{role:"user",content:"ignored during local upstream quota cooldown"}]})
  });
  assert.equal(limited.status,429,"server must preserve actual upstream Free quota exhaustion");
  const obj=await limited.json();
  assert.match(obj.error.message,/quota is exhausted/i);
  assert.ok(obj.retryAfterMs>0,"native cooldown must expose an expiry");
  console.log("QA_OPEN_CODE_NATIVE quota_guard_http429=PASS no_provider_request=PASS");
 } else {
  console.log("QA_OPEN_CODE_NATIVE quota_available=YES infer_test_skipped_to_avoid_unnecessary_usage");
 }
 console.log("QA_OPEN_CODE_NATIVE auth401=PASS health200=PASS official_v2_ready=PASS secrets_private=PASS");
})().catch(e=>{console.error("QA_NATIVE_FAILURE",e.message);process.exitCode=1;});
