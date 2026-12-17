import test from "node:test";
import assert from "node:assert/strict";
import {aggregateSamples,scoreAggregate,percentile,BENCH_VERSION} from "../../src/lib/models/benchmarkMetrics.js";
import {probeBenchmark} from "../../src/lib/models/benchmarkProbe.js";
import {createBenchmarkRun,recordBenchmarkSample,readRunSamples,summarizeRun,leaderboard,benchmarkRunDetails} from "../../src/lib/models/benchmarkRepo.js";
import {saveCatalog} from "../../src/lib/models/modelControl.js";
import {createJob} from "../../src/lib/models/modelJobs.js";

const priced={input:0.2,output:0.6};
const samples=n=>Array.from({length:n},(_,i)=>({
 ok:true,httpStatus:200,ttftMs:100+i,e2eMs:450+i,tpotMs:10,outputTps:45,
 outputTokens:34,inputTokens:20,estimatedCostUsd:0.00005,qualityPass:null,stream:true
}));
test("P2 sample percentiles and immutable source coverage",()=>{
 assert.equal(percentile([100,200,300,400,500],.95),480);
 assert.equal(percentile([], .95),null);
 const a=aggregateSamples(samples(20),{modelId:"fixture/synthetic",profile:"streaming"});
 assert.equal(a.attempts,20);assert.equal(a.successes,20);
 assert.equal(a.confidence,"rankable");assert.equal(a.balanced.status,"ranked");
 assert.ok(a.balanced.score<=100&&a.balanced.score>=0);
 assert.equal(a.ttftP50Ms,109.5);
});
test("P2 cannot fabricate benchmark score from one ping or unknown token/cost",()=>{
 const one=aggregateSamples(samples(1));assert.equal(one.balanced.score,null);
 const unknown=aggregateSamples(samples(20).map(x=>({...x,outputTps:null,estimatedCostUsd:null,outputTokens:null})));
 assert.equal(unknown.balanced.score,null);
 assert.ok(unknown.balanced.missing.includes("tps"));
 assert.ok(unknown.balanced.missing.includes("cost"));
 assert.equal(unknown.reliable.status,"unranked","Reliability profile still requires measured TTFT and TPS under its published rubric");
});
test("P2 error mix remains visible and lowers reliability",()=>{
 const entries=[...samples(16),...Array.from({length:4},(_,i)=>({ok:false,httpStatus:i<2?429:503,errorCategory:"bad"}))];
 const a=aggregateSamples(entries);
 assert.equal(a.successRate,0.8);assert.equal(a.errors.rateLimited,2);assert.equal(a.errors.serverError,2);
});
test("P2 streaming probe parses SSE across chunk boundaries without storing body",async()=>{
 const encoder=new TextEncoder();
 const text=[
  'data: {"choices":[{"delta":{"content":"READY"}}]}\n\n',
  'data: {"choices":[{"delta":{"content":" DONE"}}]}\n\n',
  'data: {"usage":{"prompt_tokens":12,"completion_tokens":6}}\n\n',
  'data: [DONE]\n\n'
 ].join("");
 const response=new Response(new ReadableStream({
  start(controller){
   for(let i=0;i<text.length;i+=7)controller.enqueue(encoder.encode(text.slice(i,i+7)));
   controller.close();
  }}),{status:200,headers:{"Content-Type":"text/event-stream"}});
 const m=await probeBenchmark({model:"fixture/stream",profile:"streaming",headers:{},price:priced,
  fetchImpl:async()=>response});
 assert.equal(m.ok,true);assert.equal(m.inputTokens,12);assert.equal(m.outputTokens,6);
 assert.ok(m.ttftMs!==null&&m.e2eMs!==null);
 assert.ok(m.estimatedCostUsd>0);
 assert.equal("response" in m,false);
});
test("P2 streamed upstream errors and missing DONE never receive pass",async()=>{
 const res=new Response('event: error\ndata: {"error":{"message":"rate limited"}}\n\n',{status:200,headers:{"content-type":"text/event-stream"}});
 const m=await probeBenchmark({model:"fixture/error",profile:"streaming",headers:{},fetchImpl:async()=>res});
 assert.equal(m.ok,false);assert.equal(m.errorCategory,"upstream-stream-or-payload-error");
});
test("P2 non-stream JSON conformance is separate from quality/IQ",async()=>{
 const mock=async()=>new Response(JSON.stringify({choices:[{message:{content:'{"ready":true}'}}],usage:{prompt_tokens:10,completion_tokens:4}}),{status:200,headers:{"Content-Type":"application/json"}});
 const m=await probeBenchmark({model:"fixture/json",profile:"quality",headers:{},fetchImpl:mock});
 assert.equal(m.ok,true);assert.equal(m.qualityPass,true);assert.equal(m.outputTps,null);
});
test("P2 persisted benchmark runs and leaderboard survive reload",async()=>{
 const modelId=await saveCatalog({provider:"fixture-p2",model:"qualified"});
 const runId=await createBenchmarkRun({jobId:"qa-benchmark",modelId,profile:"streaming",repeats:20,maxOutputTokens:128,promptHash:"synthetic-prompt-hash"});
 for(const [index,result] of samples(20).entries())
  await recordBenchmarkSample({runId,modelId,profile:"streaming",index,result:{...result,ttftMs:4000,e2eMs:18000,outputTps:15,estimatedCostUsd:0.002}});
 await recordBenchmarkSample({runId,modelId,profile:"streaming",index:0,result:samples(1)[0]});
 assert.equal((await readRunSamples(runId)).length,20,"duplicate sample must be ignored");
 const agg=await summarizeRun({runId,modelId,profile:"streaming"});
 assert.equal(agg.balanced.status,"ranked");
 const data=await leaderboard({profile:"streaming",sort:"balanced",q:"fixture-p2"});
 assert.equal(data.total,1);assert.equal(data.rows[0].score,agg.balanced.score);
 const detail=await benchmarkRunDetails(runId);
 assert.equal(detail.samples.length,20);assert.equal(detail.run.version,BENCH_VERSION);
});
test("P2 paid benchmark job requires explicit approval, request and token bounds",async()=>{
 await assert.rejects(()=>createJob("benchmark-all",{maxModels:1,repeats:5}),/confirmation/);
 await assert.rejects(()=>createJob("benchmark-all",{maxModels:12,repeats:50,maxRequests:20,allowPaid:true}),/exceeds/);
 const {job}=await createJob("benchmark-all",{maxModels:2,repeats:5,maxRequests:10,allowPaid:true,profile:"quality"});
 assert.equal(job.options.maxRequests,10);assert.equal(job.options.repeats,5);
 const {modelDb}=await import("../../src/lib/models/modelControl.js");
 await (await modelDb()).query("UPDATE modeljobs SET state='completed' WHERE id=$1",[job.id]);
});

import {recommendBenchmarked,canarySelected,benchmarkCanaryMode,resetBenchmarkRoutingCache} from "../../src/lib/models/benchmarkRouting.js";

test("P2 benchmark routing refuses immature candidates and proposes mature ranking",async()=>{
 const a="fixture-p2/qualified",b="fixture-p2/faster";
 resetBenchmarkRoutingCache();
 let proposal=await recommendBenchmarked([a,b]);
 assert.equal(proposal.eligible,false);
 await saveCatalog({provider:"fixture-p2",model:"faster"});
 const runId=await createBenchmarkRun({jobId:"routing-benchmark",modelId:b,profile:"streaming",
  repeats:20,maxOutputTokens:128,promptHash:"routing-synthetic"});
 for(const [index,x] of samples(20).entries()){
  const sample={...x,ttftMs:50,e2eMs:290,outputTps:90,estimatedCostUsd:0.00001};
  await recordBenchmarkSample({runId,modelId:b,profile:"streaming",index,result:sample});
 }
 await summarizeRun({runId,modelId:b,profile:"streaming"});
 resetBenchmarkRoutingCache();
 proposal=await recommendBenchmarked([a,b]);
 assert.equal(proposal.eligible,true);
 assert.equal(proposal.recommended,b);
 assert.deepEqual(proposal.ordered,[b,a]);
});
test("P2 active benchmark canary requires BOTH routing flags and an approved cohort",()=>{
 const previousMode=process.env.TOPROUTER_SMART_ROUTING_MODE;
 const previousBench=process.env.TOPROUTER_BENCHMARK_ROUTING_MODE;
 const previousPercent=process.env.TOPROUTER_BENCHMARK_CANARY_PERCENT;
 try{
  process.env.TOPROUTER_SMART_ROUTING_MODE="shadow";
  process.env.TOPROUTER_BENCHMARK_ROUTING_MODE="canary";
  process.env.TOPROUTER_BENCHMARK_CANARY_PERCENT="100";
  assert.equal(benchmarkCanaryMode("group_fixture").mode,"shadow");
  process.env.TOPROUTER_SMART_ROUTING_MODE="active";
  assert.equal(benchmarkCanaryMode("group_fixture").mode,"canary");
  process.env.TOPROUTER_BENCHMARK_CANARY_PERCENT="0";
  assert.equal(benchmarkCanaryMode("group_fixture").mode,"shadow");
  assert.equal(canarySelected("",100),false);
 }finally{
  for(const [key,value] of [["TOPROUTER_SMART_ROUTING_MODE",previousMode],
   ["TOPROUTER_BENCHMARK_ROUTING_MODE",previousBench],
   ["TOPROUTER_BENCHMARK_CANARY_PERCENT",previousPercent]]){
   if(value===undefined)delete process.env[key];else process.env[key]=value;
  }
 }
});
