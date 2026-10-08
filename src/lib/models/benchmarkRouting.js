import {createHash} from "node:crypto";
import {benchmarkDb} from "./benchmarkRepo.js";
import {BENCH_VERSION} from "./benchmarkMetrics.js";
// Benchmark ranking is only a proposal. Legacy Combo remains authoritative
// unless BOTH smart routing and explicit benchmark canary gates are enabled.
const cache=new Map();
const CACHE_MS=12000;
const safeKey=m=>typeof m==="string"&&m.length>0&&m.length<300;
export function canarySelected(groupId,percent){
 const rate=Number(percent);
 if(!groupId||![1,5,25,100].includes(rate))return false;
 const hex=createHash("sha256").update(String(groupId)).digest("hex").slice(0,8);
 return parseInt(hex,16)%10000<rate*100;
}
export async function recommendBenchmarked(models,{profile="streaming",minSamples=20}={}){
 const list=[...new Set(models)].filter(safeKey);
 if(list.length<2||list.length>24)return {eligible:false,reason:"too-few-or-many-candidates"};
 const cacheKey=list.join("\0")+"|"+profile,now=Date.now(),hit=cache.get(cacheKey);
 if(hit&&now-hit.at<CACHE_MS)return hit.value;
 const db=await benchmarkDb();
 const result=await db.all("SELECT modelid,summary,version FROM modelbenchmarkaggregates WHERE profile=? AND version=? AND modelid IN ("+list.map(()=>"?").join(",")+")",
 [profile,BENCH_VERSION,...list]);
 const byId=new Map(result.map(x=>{let parsed;try{parsed=typeof x.summary==="string"?JSON.parse(x.summary):x.summary}catch{parsed=null};return [x.modelid,parsed]}));
 const scores=list.map(modelId=>{
  const aggregate=byId.get(modelId),score=aggregate?.balanced?.score;
  return {modelId,score:Number.isFinite(score)&&aggregate.attempts>=minSamples&&aggregate.confidence==="rankable"?score:null,
   samples:aggregate?.attempts||0,coverage:aggregate?.confidence||"missing"};
 });
 const eligible=scores.every(x=>x.score!==null);
 const ordered=eligible?[...scores].sort((a,b)=>b.score-a.score||list.indexOf(a.modelId)-list.indexOf(b.modelId)).map(x=>x.modelId):list;
 const value={eligible,baseline:list[0],recommended:ordered[0],ordered,scores,
  reason:eligible?"mature-comparable-v1":"benchmark-samples-or-metrics-insufficient",profile,version:BENCH_VERSION};
 if(cache.size>100)cache.clear();
 cache.set(cacheKey,{at:now,value});
 return value;
}
export function benchmarkCanaryMode(groupId){
 const mode=process.env.TOPROUTER_BENCHMARK_ROUTING_MODE;
 const percent=Number(process.env.TOPROUTER_BENCHMARK_CANARY_PERCENT||0);
 const active=process.env.TOPROUTER_SMART_ROUTING_MODE==="active";
 return {mode:mode==="canary"&&active&&canarySelected(groupId,percent)?"canary":"shadow",
  percent:[1,5,25,100].includes(percent)?percent:0,active};
}
export function resetBenchmarkRoutingCache(){cache.clear()}
