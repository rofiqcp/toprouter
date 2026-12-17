// P2 benchmark statistics: homogeneous workloads, no rank for missing metrics.
// v1 deliberately measures availability/performance, NOT general model intelligence.
export const BENCH_VERSION="p2-bench-v3";
export const BENCH_PROFILES=Object.freeze({
 latency:{prompt:"Respond with exactly the word READY.",maxOutputTokens:64,stream:false,quality:false},
 streaming:{prompt:"Write a concise explanation of how to make a paper airplane in three steps.",maxOutputTokens:128,stream:true,quality:false},
 stability:{prompt:"Reply with the word READY.",maxOutputTokens:64,stream:false,quality:false},
 quality:{prompt:"Reply with only a valid JSON object containing a boolean key named ready whose value is true.",maxOutputTokens:96,stream:false,quality:true},
 suite:{prompt:"Versioned local screening",maxOutputTokens:256,stream:false,quality:true},
 tool:{prompt:"Call the add function with a=2 and b=3. Do not provide a normal text answer.",maxOutputTokens:96,stream:false,quality:true}
});
export const BENCH_WEIGHTS=Object.freeze({
 balanced:{reliability:40,ttft:20,tps:20,p95:10,cost:10},
 fastest:{reliability:25,ttft:35,tps:30,p95:10,cost:0},
 reliable:{reliability:70,ttft:10,tps:10,p95:10,cost:0},
 cheapest:{reliability:40,ttft:10,tps:10,p95:10,cost:30},
 quality:{reliability:30,quality:70},
});
export const BENCH_SLO=Object.freeze({ttftMs:1600,tps:35,p95Ms:9000,costPer1kOutputUsd:0.01});
const round=(v,n=2)=>Number(v.toFixed(n));
export function percentile(numbers,q){
 const a=numbers.filter(x=>typeof x==="number"&&Number.isFinite(x)&&x>=0).sort((a,b)=>a-b);
 if(!a.length)return null;
 const position=(a.length-1)*q,lower=Math.floor(position),upper=Math.ceil(position);
 return round(a[lower]+(a[upper]-a[lower])*(position-lower));
}
const avg=a=>a.length?round(a.reduce((x,y)=>x+y,0)/a.length,5):null;
const valid=v=>typeof v==="number"&&Number.isFinite(v)&&v>=0;
const scoreRatio=(observed,target,lowerBetter)=>lowerBetter?100*Math.min(1,target/Math.max(observed,1e-9)):100*Math.min(1,observed/target);
export function scoreAggregate(a,mode="balanced"){
 let weights=BENCH_WEIGHTS[mode]||BENCH_WEIGHTS.balanced;
 // Non-stream tasks cannot measure TTFT or decode TPS; never mix these profiles
 // with streaming candidate scores. JSON evaluation tests objective tasks only.
 if(a.profile==="latency")weights={reliability:40,p95:45,cost:15};
 if(a.profile==="stability")weights={reliability:70,p95:30};
 if(["quality","tool","suite"].includes(a.profile))weights={reliability:30,quality:70};
 const fields={
  reliability:valid(a.successRate)?100*a.successRate:null,
  quality:valid(a.qualityAccuracy)?100*a.qualityAccuracy:null,
  ttft:valid(a.ttftP50Ms)?scoreRatio(a.ttftP50Ms,BENCH_SLO.ttftMs,true):null,
  tps:valid(a.outputTps)?scoreRatio(a.outputTps,BENCH_SLO.tps,false):null,
  p95:valid(a.latencyP95Ms)?scoreRatio(a.latencyP95Ms,BENCH_SLO.p95Ms,true):null,
  cost:valid(a.costPer1kOutputUsd)?scoreRatio(a.costPer1kOutputUsd,BENCH_SLO.costPer1kOutputUsd,true):null
 };
 const missing=Object.keys(weights).filter(k=>weights[k]>0&&fields[k]===null);
 const enough=a.attempts>=20&&a.successes>=15;
 if((a.profile==="quality"&&a.qualityCaseCount<5)||(a.profile==="suite"&&a.qualityCaseCount<20))missing.push("objective-task-coverage");
 if(missing.length||!enough)return {score:null,status:"unranked",missing,reason:missing.length?"Missing "+missing.join(", "):"Requires 20 attempts and 15 valid responses"};
 const total=Object.entries(weights).reduce((n,[k,w])=>n+w*fields[k]/100,0);
 return {score:round(total,1),status:"ranked",missing:[],reason:null};
}
export function aggregateSamples(samples,{profile="streaming",modelId=null}={}){
 const rows=Array.isArray(samples)?samples:[];
 const ok=rows.filter(x=>x.ok===true),successes=ok.length,attempts=rows.length;
 const numbers=(key)=>ok.map(x=>x[key]).filter(valid);
 const errors={timeout:0,rateLimited:0,serverError:0,clientError:0,invalid:0};
 for(const x of rows.filter(x=>!x.ok)){
  const s=Number(x.httpStatus||0);
  if(x.errorCategory==="timeout")errors.timeout++;
  else if(s===429)errors.rateLimited++;
  else if(s>=500)errors.serverError++;
  else if(s>=400)errors.clientError++;
  else errors.invalid++;
 }
 const tokens=numbers("outputTokens"),cost=numbers("estimatedCostUsd");
 const totalCost=cost.length?round(cost.reduce((a,b)=>a+b,0),8):null;
 const totalOutput=tokens.reduce((a,b)=>a+b,0);
 const latency=numbers("e2eMs"),ttft=numbers("ttftMs"),tps=numbers("outputTps");
 const agg={
  modelId,profile,version:BENCH_VERSION,attempts,successes,failures:attempts-successes,
  successRate:attempts?round(successes/attempts,5):null,
  errors,latencyP50Ms:percentile(latency,.5),latencyP95Ms:percentile(latency,.95),
  latencyP99Ms:percentile(latency,.99),ttftP50Ms:percentile(ttft,.5),
  ttftP95Ms:percentile(ttft,.95),outputTps:avg(tps),tpotMs:avg(numbers("tpotMs")),
  outputTokens:totalOutput||null,
  itlChunkP50Ms:percentile(numbers("itlChunkP50Ms"),.5),
  chunkCount:Math.round(numbers("chunkCount").reduce((a,b)=>a+b,0)),
  throughputRequestsPerSecond:null,
  estimatedCostUsd:totalCost,costPer1kOutputUsd:totalCost!==null&&totalOutput>0?round(totalCost*1000/totalOutput,8):null,
  qualityAccuracy:["quality","tool","suite"].includes(profile)&&attempts?round(rows.filter(x=>x.qualityPass===true).length/attempts,4):null,
  qualityCaseCount:["quality","suite"].includes(profile)?new Set(rows.map(x=>x.caseId).filter(Boolean)).size:0,
  categories:profile==="suite"?Object.fromEntries(["math","reasoning","coding","instruction","retrieval"].map(category=>{
   const group=rows.filter(x=>x.caseId?.startsWith(category+"-"));return [category,{attempts:group.length,passed:group.filter(x=>x.qualityPass===true).length}];
  })):null,
  measuredAt:new Date().toISOString(),
  confidence:attempts>=20&&successes>=15?"rankable":attempts>=5?"provisional":"insufficient",
  note:"Metrics are client-observed and per-profile. Token-dependent fields absent when provider usage is missing. Cost based on configured rates only, not actual invoice."
 };
 for(const mode of Object.keys(BENCH_WEIGHTS))agg[mode]=scoreAggregate(agg,mode);
 return agg;
}
