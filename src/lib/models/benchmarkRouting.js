import { firstRow, resultRows } from "../db/queryResults.js";
import {createHash,randomUUID} from "node:crypto";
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
 const result=await db.query("SELECT modelid,summary,version FROM modelbenchmarkaggregates WHERE profile=$1 AND version=$2 AND modelid=ANY($3::text[])",
 [profile,BENCH_VERSION,list]).then(resultRows);
 const byId=new Map(result.map(x=>{
  let parsed;try{parsed=typeof x.summary==="string"?JSON.parse(x.summary):x.summary}catch{parsed=null}
  return [x.modelid,parsed]
 }).filter(([_,record])=>record?.workloadKey==="streaming:c1:out128:chat" &&
  Number.isFinite(Date.parse(record.measuredAt)) &&
  Date.now()-Date.parse(record.measuredAt)<=7*24*60*60_000));
 const scores=list.map(modelId=>{
  const aggregate=byId.get(modelId),score=aggregate?.balanced?.score;
  return {modelId,score:Number.isFinite(score)&&aggregate.attempts>=minSamples&&aggregate.confidence==="rankable"?score:null,
   samples:aggregate?.attempts||0,coverage:aggregate?.confidence||"missing"};
 });
 const eligible=scores.every(x=>x.score!==null);
 const ordered=eligible?[...scores].sort((a,b)=>b.score-a.score||list.indexOf(a.modelId)-list.indexOf(b.modelId)).map(x=>x.modelId):list;
 const value={eligible,baseline:list[0],recommended:ordered[0],ordered,scores,
  reason:eligible?"mature-comparable-v2":"benchmark-samples-or-metrics-insufficient-or-stale",profile,version:BENCH_VERSION};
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


// Distributed canary circuit guard: records only status and header-arrival
// latency (NOT TTFT or full-stream E2E) in PostgreSQL. A safety latch outlives
// PM2 restart. It cannot turn ON active routing; it can only block it.
let guardInit;
async function canaryDb(){
 if(!guardInit)guardInit=(async()=>{
  const db=await benchmarkDb();
  for(const sql of [
   "CREATE TABLE IF NOT EXISTS benchmarkcanaryevents(id TEXT PRIMARY KEY,variant TEXT NOT NULL,httpstatus INTEGER NOT NULL,headerms REAL NOT NULL,createdms TEXT NOT NULL)",
   "CREATE INDEX IF NOT EXISTS bce_created ON benchmarkcanaryevents(createdms)",
   "CREATE TABLE IF NOT EXISTS benchmarkcanaryguard(id TEXT PRIMARY KEY,halteduntilms TEXT NOT NULL,reason TEXT NOT NULL,updatedat TEXT NOT NULL)"
  ])await db.query(sql);
  return db;
 })().catch(e=>{guardInit=null;throw e});
 return guardInit;
}
const p95=xs=>{const a=xs.filter(x=>Number.isFinite(x)&&x>=0).sort((a,b)=>a-b);return a.length?a[Math.ceil(.95*a.length)-1]:null};
export function evaluateCanarySafety(events){
 const recent=events.filter(x=>Number(x.createdms)>=Date.now()-15*60_000);
 const group=variant=>recent.filter(x=>x.variant===variant).slice(0,50);
 const canary=group("canary"),baseline=group("baseline");
 const failureRate=rows=>rows.length?rows.filter(x=>[408,429,502,503,504].includes(Number(x.httpstatus))).length/rows.length:0;
 const bad=failureRate(canary),old=failureRate(baseline);
 const header=rows=>p95(rows.filter(x=>Number(x.httpstatus)>=200&&Number(x.httpstatus)<300).map(x=>Number(x.headerms)));
 const headCanary=header(canary),headOld=header(baseline);
 if(canary.length>=10 && bad>=.30)return {stop:true,reason:"canary-failure-rate-absolute",bad,old};
 if(canary.length>=20&&baseline.length>=20){
  if(bad>old+.05&&bad>.10)return {stop:true,reason:"canary-failure-rate-regression",bad,old};
  if(headCanary!==null&&headOld!==null&&headOld>=100&&headCanary>headOld*1.5)
   return {stop:true,reason:"canary-response-header-latency-regression",bad,old};
 }
 return {stop:false,reason:"below-stop-threshold",bad,old,
  canarySamples:canary.length,baselineSamples:baseline.length,canaryHeaderP95Ms:headCanary,baselineHeaderP95Ms:headOld};
}
export async function mayUseBenchmarkCanary(){
 const db=await canaryDb();
 const row=await db.query("SELECT halteduntilms FROM benchmarkcanaryguard WHERE id='global'").then(firstRow);
 return !row||Number(row.halteduntilms)<Date.now();
}
export async function recordBenchmarkCanarySignal({variant,httpStatus,headerMs}){
 if(!["canary","baseline"].includes(variant))return;
 const db=await canaryDb(),t=Date.now();
 await db.query("INSERT INTO benchmarkcanaryevents(id,variant,httpstatus,headerms,createdms) VALUES($1,$2,$3,$4,$5)",
  [randomUUID(),variant,Number(httpStatus)||0,Number.isFinite(headerMs)?headerMs:0,String(t)]);
 const events=await db.query("SELECT variant,httpstatus,headerms,createdms FROM benchmarkcanaryevents WHERE createdms>=$1 ORDER BY createdms DESC LIMIT 200",
  [String(t-15*60_000)]).then(resultRows);
 const rule=evaluateCanarySafety(events);
 if(rule.stop){
  // On every backend replica, mayUseBenchmarkCanary consults this durable latch.
  await db.query("INSERT INTO benchmarkcanaryguard(id,halteduntilms,reason,updatedat) VALUES('global',$1,$2,$3) ON CONFLICT(id) DO UPDATE SET halteduntilms=excluded.halteduntilms,reason=excluded.reason,updatedat=excluded.updatedat",
   [String(Number.MAX_SAFE_INTEGER),rule.reason,new Date(t).toISOString()]);
 }
 return rule;
}
export async function readBenchmarkCanaryGuard(){
 const db=await canaryDb();
 const row=await db.query("SELECT * FROM benchmarkcanaryguard WHERE id='global'").then(firstRow);
 return {suspended:!!row&&Number(row.halteduntilms)>Date.now(),untilMs:Number(row?.halteduntilms||0),reason:row?.reason||null};
}
