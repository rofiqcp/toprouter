import test from "node:test";
import assert from "node:assert/strict";
import {BENCH_VERSION,aggregateSamples} from "../../src/lib/models/benchmarkMetrics.js";
import {QUALITY_TASKS,QUALITY_SUITE_VERSION,qualityTask,evaluateQuality} from "../../src/lib/models/benchmarkQuality.js";
import {runContractFixtures,checkContract} from "../../src/lib/models/benchmarkConformance.js";
import {probeBenchmark} from "../../src/lib/models/benchmarkProbe.js";
import {saveCatalog} from "../../src/lib/models/modelControl.js";
import {createJob} from "../../src/lib/models/modelJobs.js";
import {createBenchmarkRun,recordBenchmarkSample,recordBenchmarkBatch,summarizeRun,leaderboard,benchmarkRunDetails} from "../../src/lib/models/benchmarkRepo.js";
const example={ok:true,status:200,stream:true,e2eMs:1250,ttftMs:90,tpotMs:12,outputTps:65,
 inputTokens:20,outputTokens:42,estimatedCostUsd:.00001,itlChunkP50Ms:11,chunkCount:10,tokenSource:"provider_usage",protocol:"chat"};
const make=n=>Array.from({length:n},(_,i)=>({...example,e2eMs:1200+i}));
test("P2 objective dataset has five distinct seeded tasks with deterministic validators",()=>{
 assert.equal(QUALITY_TASKS.length,5);
 assert.equal(new Set(QUALITY_TASKS.map(t=>t.id)).size,5);
 assert.equal(qualityTask(0).id,"json-boolean");
 assert.equal(evaluateQuality('{"ready":true}',0),true);
 assert.equal(evaluateQuality("42",1),true);
 assert.equal(evaluateQuality("Tokyo",2),true);
 assert.equal(evaluateQuality('{"answer":25}',3),true);
 assert.equal(evaluateQuality("tobor",4),true);
 assert.equal(evaluateQuality("incorrect",4),false);
 assert.throws(()=>qualityTask(100),/Invalid/);
});
test("P2 functional-score requires 20 samples, not superficial HTTP 200s",()=>{
 const sample=make(20).map((x,i)=>({...x,stream:false,qualityPass:i<15,caseId:QUALITY_TASKS[i%5].id}));
 const summary=aggregateSamples(sample,{profile:"quality"});
 assert.equal(summary.qualityAccuracy,.75);
 assert.equal(summary.balanced.status,"ranked");
 assert.ok(summary.balanced.score<100&&summary.balanced.score>50);
 assert.equal(summary.qualityCaseCount,5);
 assert.equal(aggregateSamples(sample.map(x=>({...x,caseId:QUALITY_TASKS[0].id})),{profile:"quality"}).balanced.status,"unranked");
 const few=aggregateSamples(sample.slice(0,5),{profile:"quality"});
 assert.equal(few.balanced.status,"unranked");
});
test("P2 non-stream latency and concurrent stability use valid profile-specific weights",()=>{
 const latency=aggregateSamples(make(20).map(x=>({...x,stream:false,ttftMs:null,outputTps:null,tpotMs:null})),{profile:"latency"});
 assert.equal(latency.balanced.status,"ranked","No fake TTFT or TPS required for nonstream profile");
 const stability=aggregateSamples(make(20).map(x=>({...x,stream:false,ttftMs:null,outputTps:null,estimatedCostUsd:null})),{profile:"stability"});
 assert.equal(stability.balanced.status,"ranked");
});
test("P2 protocol contracts recognize correct synthetic fixtures, reject malformed cases",()=>{
 const r=runContractFixtures();
 assert.equal(r.passed,6);assert.equal(r.total,6);assert.equal(r.liveProviderVerified,false);
 assert.deepEqual(r.results.map(x=>x.protocol).sort(),[
  "anthropic-messages","gemini-content","openai-chat","openai-responses","openai-stream","openai-tools"].sort());
 assert.equal(checkContract("openai-tools",{choices:[{message:{tool_calls:[{type:"function",function:{name:"clock",arguments:"not-json"}}]}}]}).ok,false);
 assert.equal(checkContract("gemini-content",{candidates:[]}).ok,false);
});
test("P2 OpenAI Responses synthetic nonstream probe provides token accounting",async()=>{
 let route="",payload;
 const probe=await probeBenchmark({model:"fixture/responses",profile:"latency",protocol:"responses",headers:{},
  fetchImpl:async(uri,options)=>{
   route=uri;payload=JSON.parse(options.body);
   return new Response(JSON.stringify({output:[{type:"message",content:[{type:"output_text",text:"READY"}]}],
     usage:{input_tokens:9,output_tokens:3}}),{status:200,headers:{"content-type":"application/json"}});
  }});
 assert.ok(route.endsWith("/api/v1/responses"));
 assert.equal(payload.max_output_tokens,64);
 assert.equal(probe.ok,true);assert.equal(probe.outputTokens,3);assert.equal(probe.protocol,"responses");
 assert.equal(probe.outputTps,null);
});
test("P2 streaming chunk intervals are labeled chunk, not per-token, and token source recorded",async()=>{
 const enc=new TextEncoder(),chunks=[
  'data: {"choices":[{"delta":{"content":"Hello"}}]}\n\n',
  'data: {"choices":[{"delta":{"content":" there"}}]}\n\n',
  'data: {"usage":{"prompt_tokens":13,"completion_tokens":4}}\n\n',
  "data: [DONE]\n\n"
 ];
 const response=new Response(new ReadableStream({
  async start(c){for(const x of chunks){c.enqueue(enc.encode(x));await new Promise(r=>setTimeout(r,3));}c.close()}
 }),{status:200,headers:{"content-type":"text/event-stream"}});
 const x=await probeBenchmark({model:"fixture/stream",profile:"streaming",headers:{},fetchImpl:async()=>response});
 assert.equal(x.ok,true);assert.equal(x.chunkCount,2);
 assert.ok(Number.isFinite(x.itlChunkP50Ms));assert.equal(x.tokenSource,"provider_usage");
});
test("P2 history keeps independently reproducible runs and isolates concurrency/workload",async()=>{
 const modelId=await saveCatalog({provider:"fixture-v2",model:"same"});
 const save=async (job,concurrency,outputCap,latency)=>{
  const runId=await createBenchmarkRun({jobId:job,modelId,profile:"stability",repeats:20,
   maxOutputTokens:outputCap,concurrency,seed:12345,promptHash:"fixture-v2-hash-"+QUALITY_SUITE_VERSION});
  for(let i=0;i<20;i++){
   await recordBenchmarkSample({runId,modelId,profile:"stability",index:i,
    result:{...example,stream:false,e2eMs:latency}});
  }
  await recordBenchmarkBatch({runId,index:0,concurrency,samples:make(20),elapsedMs:800});
  return summarizeRun({runId,modelId,profile:"stability"});
 };
 const one=await save("h-v2-first",1,64,18000);
 assert.equal(one.goodputRps,25);
 const two=await save("h-v2-second",1,64,1000);
 assert.ok(two.scoreDelta>0);
 const other=await save("h-v2-parallel",4,64,800);
 assert.equal(other.scoreDelta,null,"Different concurrency must not compare with earlier c1 runs");
 const c1=await leaderboard({profile:"stability",concurrency:1,maxOutputTokens:64,q:"fixture-v2"});
 const c4=await leaderboard({profile:"stability",concurrency:4,maxOutputTokens:64,q:"fixture-v2"});
 assert.equal(c1.total,1);assert.equal(c4.total,1);
 assert.ok(c1.rows[0].workloadKey!==c4.rows[0].workloadKey);
 const details=await benchmarkRunDetails("h-v2-second:"+modelId+":stability");
 assert.equal(details.history.length,2);assert.equal(details.metadata.concurrency,1);
});
test("P2 approved shortlist and stability concurrency are bounded; no unknown paid calls",async()=>{
 await assert.rejects(()=>createJob("benchmark-all",{
  maxModels:12,repeats:10,maxRequests:200,allowPaid:true,modelIds:["wrong-value"]
 }),/Model selection/);
 const ids=["fixture-v2/one","fixture-v2/two"];
 const {job}=await createJob("benchmark-all",{allowPaid:true,profile:"stability",
  modelIds:ids,maxModels:12,repeats:5,maxRequests:10,concurrency:4});
 assert.deepEqual(job.options.modelIds,ids);assert.equal(job.options.maxModels,2);
 assert.equal(job.options.concurrency,4);
});

import {evaluateCanarySafety,recordBenchmarkCanarySignal,mayUseBenchmarkCanary,readBenchmarkCanaryGuard} from "../../src/lib/models/benchmarkRouting.js";

test("P2 canary stops on synthetic 20-response error regression against baseline",()=>{
 const now=Date.now(),baseline=Array.from({length:20},(_,i)=>({variant:"baseline",httpstatus:200,headerms:250,createdms:String(now-i)}));
 const canary=Array.from({length:20},(_,i)=>({variant:"canary",httpstatus:i<4?503:200,headerms:260,createdms:String(now-i)}));
 const decision=evaluateCanarySafety([...baseline,...canary]);
 assert.equal(decision.stop,true);assert.equal(decision.reason,"canary-failure-rate-regression");
 const healthy=evaluateCanarySafety([...baseline,...canary.map(x=>({...x,httpstatus:200}))]);
 assert.equal(healthy.stop,false);
});
test("P2 canary circuit guard latches in DB and rejects active cohort",async()=>{
 const empty=await readBenchmarkCanaryGuard();
 assert.equal(empty.suspended,false);
 for(let i=0;i<10;i++){
  await recordBenchmarkCanarySignal({variant:"canary",httpStatus:i<4?503:200,headerMs:200});
 }
 assert.equal(await mayUseBenchmarkCanary(),false);
 const guard=await readBenchmarkCanaryGuard();
 assert.equal(guard.suspended,true);
 assert.ok(guard.untilMs>Date.now());
});
