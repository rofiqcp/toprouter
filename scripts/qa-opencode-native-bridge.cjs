#!/usr/bin/env node
// Local-only bridge smoke checks, with optional real CLI-backed inference.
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
 if (process.argv.includes("--infer")) {
  const resp = await fetch(url+"/zen/v1/chat/completions",{
    method:"POST",
    headers:{Authorization:"Bearer "+cfg.bridgeToken,"Content-Type":"application/json"},
    body:JSON.stringify({
      model: process.env.OPENCODE_TEST_MODEL || "inkling-2-small-free",
      messages:[{role:"user",content:"Respond exactly BRIDGE_TEST_OK"}],stream:false,
    }),
    signal:AbortSignal.timeout(115000),
  });
  const body = await resp.json();
  console.log("INFER_HTTP",resp.status,"CHOICES",body.choices?.length||0,
    "ERROR",String(body.error?.message||"").slice(0,180));
  assert.equal(resp.status,200,"CLI-backed completion should succeed");
  assert.ok(body.choices?.[0]?.message?.content?.trim(),"assistant text is required");
  console.log("INFER_TEXT",body.choices[0].message.content.slice(0,120));
 }
 console.log("QA_OPEN_CODE_NATIVE auth401=PASS health200=PASS official_v2_ready=PASS secrets_private=PASS");
})().catch(e=>{console.error("QA_NATIVE_FAILURE",e.message);process.exitCode=1;});
