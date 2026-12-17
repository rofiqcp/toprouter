import { firstRow } from "../../src/lib/db/queryResults.js";
import test from "node:test";
import assert from "node:assert/strict";
import {modelDb,cooldownPolicy,readHealth,recordHealth,claimProbe,saveCatalog,modelCatalog,saveCatalogTest,deleteCatalog} from "../../src/lib/models/modelControl.js";
import {createJob,getJob,listJobs,jobAction,acquireJob,heartbeat,updateJob,saveJobItem,nextJobItem,finishJobItem,reserveTestDispatch} from "../../src/lib/models/modelJobs.js";
import {handleComboChat} from "../../open-sse/services/combo.js";
const policy=cooldownPolicy({enabled:true,durationSeconds:5,threshold:2});
const log={info(){},warn(){}};
test("P1 model catalog deduplicates provider+model and retains status",async()=>{
 const db=await modelDb();assert.ok(db);
 const id=await saveCatalog({provider:"qa",model:"alfa",name:"Alpha"});
 await saveCatalog({provider:"qa",model:"alfa",name:"Alpha Reloaded"});
 await saveCatalogTest(id,{ok:true,latencyMs:123});
 const data=await modelCatalog({q:"alfa"});
 assert.equal(data.total,1);assert.equal(data.models[0].latencyms,123);
});
test("P1 two transient failures open cooldown; only one half-open probe is leased",async()=>{
 const id="qa/circuit";
 await recordHealth(id,{ok:false,status:503},policy);
 assert.equal((await readHealth(id)).state,"healthy");
 await recordHealth(id,{ok:false,status:503},policy);
 const hot=await readHealth(id);assert.equal(hot.state,"cooldown");
 const db=await modelDb();
 await db.query("UPDATE modelhealth SET untilms=$1 WHERE id=$2",["1",id]);
 const observed=await readHealth(id);assert.equal(observed.state,"probe");
 const results=await Promise.all([claimProbe(id,"A"),claimProbe(id,"B"),claimProbe(id,"C")]);
 assert.equal(results.filter(Boolean).length,1);
 await recordHealth(id,{ok:true},policy);
 assert.equal((await readHealth(id)).state,"healthy");
});
test("P1 client errors and abort do not quarantine otherwise healthy models",async()=>{
 const id="qa/unchanged";
 for(let i=0;i<4;i++)await recordHealth(id,{ok:false,status:400},policy);
 assert.equal((await readHealth(id)).state,"healthy");
});
test("P1 combo bypasses cooled-down model and tries healthy candidate",async()=>{
 const id="qa/blocked";
 await recordHealth(id,{ok:false,status:503},policy);
 await recordHealth(id,{ok:false,status:503},policy);
 const called=[];
 const res=await handleComboChat({body:{messages:[{role:"user",content:"hello"}]},
  models:["qa/blocked","qa/healthy"],comboName:"qaCombo",comboStrategy:"fallback",
  autoSwitch:false,log,cooldownPolicy:policy,
  handleSingleModel:async(_,m)=>{called.push(m);return new Response(JSON.stringify({choices:[{message:{content:"OK"}}]}),{status:200})}});
 assert.equal(res.status,200);
 assert.deepEqual(called,["qa/healthy"]);
});
test("P1 background job survives beyond caller; persisted item is not replayed",async()=>{
 const {job}=await createJob("import-all",{maxModels:7});
 let claim=await acquireJob("qa-worker-A");
 assert.equal(claim.id,job.id);
 await saveJobItem(job.id,{id:"qa",provider:"qa",connectionid:"synthetic"});
 const item=await nextJobItem(job.id);assert.ok(item);
 await finishJobItem(item.id,{ok:true,latencyMs:14});
 assert.equal(await nextJobItem(job.id),undefined);
 await updateJob(job.id,"qa-worker-A",{state:"completed",total:1,completed:1,passed:1});
 assert.equal((await getJob(job.id)).state,"completed");
 assert.ok((await listJobs()).some(j=>j.id===job.id));
 await deleteCatalog("deactivate-all");
 assert.equal((await modelCatalog({q:"alfa"})).models[0].enabled,0);
 await deleteCatalog("activate-all");
 assert.equal((await modelCatalog({q:"alfa"})).models[0].enabled,1);
 await deleteCatalog("clear-imported");
});
test("P1 Test All requires explicit paid probe authorization",async()=>{
 await assert.rejects(()=>createJob("test-all",{maxModels:10}),/confirmation/);
});


test("P1 concurrent failures increment shared counter atomically",async()=>{
 const id="qa/parallel";
 const policy=cooldownPolicy({enabled:true,durationSeconds:9,threshold:3});
 await Promise.all(Array.from({length:12},()=>recordHealth(id,{ok:false,status:503},policy)));
 const health=await readHealth(id);
 assert.equal(Number(health.failures),12);
 assert.equal(health.state,"cooldown");
});
test("P1 streaming 200 records success only after stream flush",async()=>{
 const id="qa/streaming";
 await recordHealth(id,{ok:false,status:503},policy);
 const res=await handleComboChat({
   body:{messages:[{role:"user",content:"hi"}]},models:[id],
   comboName:"streamingQA",comboStrategy:"fallback",autoSwitch:false,log,
   cooldownPolicy:policy,
   handleSingleModel:async()=>new Response(new ReadableStream({
     start(controller){controller.enqueue(new TextEncoder().encode("data: hello\\n\\n"));controller.close();}
   }),{status:200,headers:{"content-type":"text/event-stream"}})
 });
 assert.equal(res.status,200);
 await res.text();
 for(let i=0;i<15;i++){
   if((await readHealth(id)).failures===0)break;
   await new Promise(resolve=>setTimeout(resolve,20));
 }
 assert.equal(Number((await readHealth(id)).failures),0);
});

import {modelMutationAllowed} from "../../src/lib/models/requestPolicy.js";

test("P1 rejects cross-origin model-job mutation but accepts same origin",()=>{
 const make=(site,origin)=>({url:"https://ai.otomasi.app/api/model-jobs",
  headers:new Headers({"sec-fetch-site":site,"origin":origin})});
 assert.equal(modelMutationAllowed(make("cross-site","https://other.invalid")),false);
 assert.equal(modelMutationAllowed(make("same-origin","https://ai.otomasi.app")),true);
 assert.equal(modelMutationAllowed(make("same-origin","https://other.invalid")),false);
});

test("P1 All Models latency and test-status sorting works",async()=>{
 const a=await saveCatalog({provider:"rank-test",model:"slow"});
 const b=await saveCatalog({provider:"rank-test",model:"fast"});
 await saveCatalogTest(a,{ok:false,latencyMs:999});
 await saveCatalogTest(b,{ok:true,latencyMs:20});
 const fast=await modelCatalog({provider:"rank-test",sort:"latency"});
 assert.deepEqual(fast.models.map(x=>x.id),[b,a]);
 const healthy=await modelCatalog({provider:"rank-test",sort:"status"});
 assert.deepEqual(healthy.models.map(x=>x.id),[b,a]);
});

test("P1 HTTP 200 SSE error event is counted as failure, not success",async()=>{
 const id="qa/stream-error";
 const strict=cooldownPolicy({enabled:true,durationSeconds:7,threshold:1});
 const payload=["event: error",'data: {"error":{"message":"upstream unavailable"}}',"",""].join(String.fromCharCode(10));
 const response=await handleComboChat({
  body:{messages:[{role:"user",content:"hi"}]},models:[id],
  comboName:"sseErrorQA",comboStrategy:"fallback",autoSwitch:false,log,
  cooldownPolicy:strict,
  handleSingleModel:async()=>new Response(new ReadableStream({
   start(controller){controller.enqueue(new TextEncoder().encode(payload));controller.close();}
  }),{status:200,headers:{"content-type":"text/event-stream"}})
 });
 assert.equal(response.status,200);
 assert.equal(await response.text(),payload,"SSE bytes must remain unchanged");
 for(let i=0;i<25;i++){
  if((await readHealth(id)).state==="cooldown")break;
  await new Promise(r=>setTimeout(r,20));
 }
 assert.equal((await readHealth(id)).state,"cooldown");
});

test("P1 Test All persists and redacts provider bearer/API-key error content",async()=>{
 const id=await saveCatalog({provider:"qa-secret-test",model:"sample"});
 const fakeBearer="Bearer "+("abc".repeat(8));
 const fakeKey="sk-proj-"+("def".repeat(8));
 await saveCatalogTest(id,{ok:false,latencyMs:12,status:503,
  error:"Provider returned "+fakeBearer+" and "+fakeKey});
 const x=await modelCatalog({q:"qa-secret-test/sample"});
 assert.equal(x.total,1);
 assert.equal(Number(x.models[0].testok),0);
 assert.ok(x.models[0].lasttest);
 assert.ok(!x.models[0].error.includes("abcabcabc"));
 assert.ok(!x.models[0].error.includes("defdefdef"));
 assert.ok(x.models[0].error.includes("[redacted]"));
});

test("P0 global job constraint rejects simultaneous conflicting job types",async()=>{
 const parallel=await Promise.allSettled([
  createJob("import-all",{}),createJob("deactivate-all",{})
 ]);
 const ok=parallel.filter(x=>x.status==="fulfilled");
 const rejected=parallel.filter(x=>x.status==="rejected");
 assert.equal(ok.length,1,JSON.stringify(parallel.map(x=>x.status)));
 assert.equal(rejected.length,1);
 assert.match(String(rejected[0].reason),/job|active|conflict/i);
 const db=await modelDb();
 assert.equal(Number((await db.query("SELECT COUNT(*) AS n FROM modeljobs WHERE state='queued'").then(firstRow)).n),1);
 await assert.rejects(()=>jobAction(ok[0].value.job.id,"resume"),e=>e.status===409);
 await assert.rejects(()=>jobAction("no-such-job","pause"),e=>e.status===404);
 await db.query("UPDATE modeljobs SET state='cancelled' WHERE id=$1",[ok[0].value.job.id]);
});

test("P0 Test All server rejects missing or invalid hard billing guards",async()=>{
 await assert.rejects(()=>createJob("test-all",{allowPaid:true,maxModels:1000}),/maxRequests/);
 await assert.rejects(()=>createJob("test-all",{allowPaid:true,maxModels:2,maxRequests:1,maxEstimatedUsd:1}),/request limit/);
 await assert.rejects(()=>createJob("test-all",{allowPaid:true,maxModels:1,maxRequests:1,maxEstimatedUsd:0}),/USD ceiling/);
});

test("P0 paid dispatch ledger respects request cap and USD estimate under concurrency",async()=>{
 const {job}=await createJob("test-all",{allowPaid:true,maxModels:2,maxRequests:2,
   maxEstimatedUsd:0.15,maxOutputTokens:64});
 const claimed=await acquireJob("P0-ledger-test");
 assert.equal(claimed.id,job.id);
 const unknown=await reserveTestDispatch(claimed,{modelId:"qa/u",estimated:false,reservedUsd:null});
 assert.equal(unknown.ok,false);
 const first=await reserveTestDispatch(claimed,{modelId:"qa/a",estimated:true,reservedUsd:0.1});
 assert.equal(first.ok,true);
 const competing=await Promise.all([
  reserveTestDispatch(claimed,{modelId:"qa/b",estimated:true,reservedUsd:0.1}),
  reserveTestDispatch(claimed,{modelId:"qa/c",estimated:true,reservedUsd:0.1})
 ]);
 assert.deepEqual(competing.map(x=>x.ok),[false,false]);
 const second=await reserveTestDispatch(claimed,{modelId:"qa/d",estimated:true,reservedUsd:0.03});
 assert.equal(second.ok,true);
 const third=await reserveTestDispatch(claimed,{modelId:"qa/e",estimated:true,reservedUsd:0.001});
 assert.equal(third.ok,false);
 assert.match(third.reason,/request limit/);
 const db=await modelDb();
 assert.equal(Number((await db.query("SELECT COUNT(*) AS n FROM modeljobdispatches WHERE jobid=$1",[job.id]).then(firstRow)).n),2);
 await db.query("UPDATE modeljobs SET state='completed' WHERE id=$1",[job.id]);
});
