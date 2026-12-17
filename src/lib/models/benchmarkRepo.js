import { firstRow, resultRows } from "../db/queryResults.js";
import {modelDb} from "./modelControl.js";
import {aggregateSamples,BENCH_VERSION,BENCH_PROFILES} from "./benchmarkMetrics.js";
import {SUITE_VERSION} from "./benchmarkSuite.js";
import {QUALITY_SUITE_VERSION} from "./benchmarkQuality.js";

let init;
const now=()=>new Date().toISOString();
const num=x=>x===null||x===undefined||!Number.isFinite(Number(x))?null:Number(x);
const parse=x=>{try{return typeof x==="string"?JSON.parse(x):x||{}}catch{return {}}};
const workload=({profile,concurrency=1,maxOutputTokens=128,protocol="chat"})=>
 profile+":c"+(profile==="stability"?concurrency:1)+":out"+maxOutputTokens+
 ":"+protocol+(profile==="suite"?":"+SUITE_VERSION:profile==="quality"?":"+QUALITY_SUITE_VERSION:profile==="tool"?":function-add-v1":"");

export async function benchmarkDb(){
 if(!init)init=(async()=>{
  const db=await modelDb();
  for(const sql of [
   "CREATE TABLE IF NOT EXISTS modelbenchmarkruns(id TEXT PRIMARY KEY,jobid TEXT NOT NULL,modelid TEXT NOT NULL,profile TEXT NOT NULL,version TEXT NOT NULL,promptsha TEXT NOT NULL,repeats INTEGER NOT NULL,maxoutputtokens INTEGER NOT NULL,startedat TEXT NOT NULL,updatedat TEXT NOT NULL)",
   "CREATE INDEX IF NOT EXISTS mbr_model_profile ON modelbenchmarkruns(modelid,profile,startedat)",
   "CREATE TABLE IF NOT EXISTS modelbenchmarksamples(id TEXT PRIMARY KEY,runid TEXT NOT NULL,modelid TEXT NOT NULL,profile TEXT NOT NULL,sequence INTEGER NOT NULL,ok INTEGER NOT NULL,httpstatus INTEGER,ttftms REAL,e2ems REAL,tpotms REAL,outputtps REAL,inputtokens INTEGER,outputtokens INTEGER,estimatedcostusd REAL,qualitypass INTEGER,errorcategory TEXT,stream INTEGER NOT NULL,createdat TEXT NOT NULL)",
   "CREATE INDEX IF NOT EXISTS mbs_run ON modelbenchmarksamples(runid,sequence)",
   "CREATE INDEX IF NOT EXISTS mbs_model ON modelbenchmarksamples(modelid,profile,createdat)",
   "CREATE TABLE IF NOT EXISTS modelbenchmarkaggregates(id TEXT PRIMARY KEY,modelid TEXT NOT NULL,profile TEXT NOT NULL,version TEXT NOT NULL,runid TEXT NOT NULL,attempts INTEGER NOT NULL,successes INTEGER NOT NULL,scorerank REAL,summary TEXT NOT NULL,updatedat TEXT NOT NULL)",
   "CREATE INDEX IF NOT EXISTS mba_profile_score ON modelbenchmarkaggregates(profile,scorerank,updatedat)",
   "CREATE TABLE IF NOT EXISTS modelbenchmarkrunmeta(runid TEXT PRIMARY KEY,workloadkey TEXT NOT NULL,concurrency INTEGER NOT NULL,seed INTEGER NOT NULL,suiteversion TEXT NOT NULL,protocol TEXT NOT NULL DEFAULT 'chat')",
   "CREATE TABLE IF NOT EXISTS modelbenchmarksampleextra(id TEXT PRIMARY KEY,caseid TEXT,itlchunkp50ms REAL,chunkcount INTEGER,tokensource TEXT,protocol TEXT)",
   "CREATE TABLE IF NOT EXISTS modelbenchmarkhistory(runid TEXT PRIMARY KEY,modelid TEXT NOT NULL,profile TEXT NOT NULL,workloadkey TEXT NOT NULL,version TEXT NOT NULL,summary TEXT NOT NULL,createdat TEXT NOT NULL)",
   "CREATE INDEX IF NOT EXISTS mbh_model_workload ON modelbenchmarkhistory(modelid,workloadkey,createdat)",
   "CREATE TABLE IF NOT EXISTS modelbenchmarkbatches(id TEXT PRIMARY KEY,runid TEXT NOT NULL,concurrency INTEGER NOT NULL,attempts INTEGER NOT NULL,successes INTEGER NOT NULL,outputtokens INTEGER NOT NULL,elapsedms REAL NOT NULL,createdat TEXT NOT NULL)",
   "CREATE INDEX IF NOT EXISTS mbbat_run ON modelbenchmarkbatches(runid)"
  ]){try{await db.query(sql);}catch(e){if(e?.code!=="23505"&&e?.code!=="42P07")throw e;}}
  return db;
 })().catch(e=>{init=null;throw e});
 return init;
}

export async function createBenchmarkRun({jobId,modelId,profile,repeats,maxOutputTokens,promptHash,concurrency=1,seed=20261009,protocol="chat"}){
 if(!BENCH_PROFILES[profile])throw Error("invalid benchmark profile");
 if(![1,2,4].includes(Number(concurrency)))throw Error("invalid concurrency");
 const db=await benchmarkDb(),id=jobId+":"+modelId+":"+profile,at=now();
 const cap=Number(maxOutputTokens)||BENCH_PROFILES[profile].maxOutputTokens;
 const key=workload({profile,concurrency,maxOutputTokens:cap,protocol});
 await db.query("INSERT INTO modelbenchmarkruns(id,jobid,modelid,profile,version,promptsha,repeats,maxoutputtokens,startedat,updatedat) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT(id) DO NOTHING",
  [id,jobId,modelId,profile,BENCH_VERSION,promptHash,repeats,cap,at,at]);
 await db.query("INSERT INTO modelbenchmarkrunmeta(runid,workloadkey,concurrency,seed,suiteversion,protocol) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(runid) DO NOTHING",
  [id,key,concurrency,seed,profile==="suite"?SUITE_VERSION:profile==="quality"?QUALITY_SUITE_VERSION:"none",protocol]);
 return id;
}

export async function recordBenchmarkSample({runId,modelId,profile,index,result}){
 const db=await benchmarkDb(),id=runId+":"+index;
 await db.query("INSERT INTO modelbenchmarksamples(id,runid,modelid,profile,sequence,ok,httpstatus,ttftms,e2ems,tpotms,outputtps,inputtokens,outputtokens,estimatedcostusd,qualitypass,errorcategory,stream,createdat) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18) ON CONFLICT(id) DO NOTHING",
 [id,runId,modelId,profile,index,result.ok?1:0,result.status||null,
  num(result.ttftMs),num(result.e2eMs),num(result.tpotMs),num(result.outputTps),
  num(result.inputTokens),num(result.outputTokens),num(result.estimatedCostUsd),
  result.qualityPass===true?1:result.qualityPass===false?0:null,
  String(result.errorCategory||"").slice(0,40)||null,result.stream?1:0,now()]);
 await db.query("INSERT INTO modelbenchmarksampleextra(id,caseid,itlchunkp50ms,chunkcount,tokensource,protocol) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(id) DO NOTHING",
  [id,String(result.caseId||"").slice(0,48)||null,num(result.itlChunkP50Ms),
  num(result.chunkCount),String(result.tokenSource||"").slice(0,24)||null,String(result.protocol||"chat").slice(0,24)]);
}

export async function readRunSamples(runId){
 const db=await benchmarkDb();
 const rows=await db.query("SELECT s.*,e.caseid,e.itlchunkp50ms,e.chunkcount,e.tokensource,e.protocol FROM modelbenchmarksamples s LEFT JOIN modelbenchmarksampleextra e ON e.id=s.id WHERE s.runid=$1 ORDER BY s.sequence",[runId]).then(resultRows);
 return rows.map(x=>({
  ok:Boolean(x.ok),httpStatus:Number(x.httpstatus??x.httpStatus)||0,
  ttftMs:num(x.ttftms),e2eMs:num(x.e2ems),tpotMs:num(x.tpotms),outputTps:num(x.outputtps),
  inputTokens:num(x.inputtokens),outputTokens:num(x.outputtokens),estimatedCostUsd:num(x.estimatedcostusd),
  qualityPass:x.qualitypass===null?null:Boolean(x.qualitypass),errorCategory:x.errorcategory,
  stream:Boolean(x.stream),caseId:x.caseid,itlChunkP50Ms:num(x.itlchunkp50ms),
  chunkCount:num(x.chunkcount),tokenSource:x.tokensource,protocol:x.protocol
 }));
}
export async function recordBenchmarkBatch({runId,index,concurrency,samples,elapsedMs}){
 const db=await benchmarkDb();
 await db.query("INSERT INTO modelbenchmarkbatches(id,runid,concurrency,attempts,successes,outputtokens,elapsedms,createdat) VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT(id) DO NOTHING",
 [runId+":batch:"+index,runId,concurrency,samples.length,samples.filter(x=>x.ok).length,
  samples.reduce((n,x)=>n+(Number(x.outputTokens)||0),0),Math.max(1,Number(elapsedMs)||1),now()]);
}
export async function summarizeRun({runId,modelId,profile}){
 const db=await benchmarkDb();
 const meta=await db.query("SELECT * FROM modelbenchmarkrunmeta WHERE runid=$1",[runId]).then(firstRow);
 const run=await db.query("SELECT * FROM modelbenchmarkruns WHERE id=$1",[runId]).then(firstRow);
 if(!run||!meta)throw Error("Benchmark run metadata missing");
 const samples=await readRunSamples(runId);
 const batches=await db.query("SELECT * FROM modelbenchmarkbatches WHERE runid=$1",[runId]).then(resultRows);
 const observedMs=batches.reduce((n,b)=>n+Number(b.elapsedms||0),0);
 const batchSuccesses=batches.reduce((n,b)=>n+Number(b.successes||0),0);
 const batchTokens=batches.reduce((n,b)=>n+Number(b.outputtokens||0),0);
 const summary={
  ...aggregateSamples(samples,{modelId,profile}),
  workloadKey:meta.workloadkey,concurrency:meta.concurrency,seed:meta.seed,
  maxOutputTokens:run.maxoutputtokens,suiteVersion:meta.suiteversion,protocol:meta.protocol,
  sampleTokenSources:[...new Set(samples.map(s=>s.tokenSource).filter(Boolean))],
  measuredBatchCount:batches.length,measuredBatchAttempts:batches.reduce((n,b)=>n+Number(b.attempts||0),0),
  goodputRps:observedMs>0?Number((batchSuccesses*1000/observedMs).toFixed(3)):null,
  goodputOutputTokensPerSec:observedMs>0&&batchTokens>0?Number((batchTokens*1000/observedMs).toFixed(3)):null,
  goodputNote:"Batch wall-clock throughput from completed batches; excludes downtime and failed in-flight batches.",
 };
 // Compute immutable per-run history and measured improvement against previous
 // same-workload runs, never against an unrelated sample distribution.
 const older=await db.query("SELECT summary FROM modelbenchmarkhistory WHERE modelid=$1 AND workloadkey=$2 AND version=$3 AND runid<>$4 ORDER BY createdat DESC LIMIT 1",
  [modelId,meta.workloadkey,BENCH_VERSION,runId]).then(firstRow);
 const previous=parse(older?.summary)?.balanced?.score;
 summary.previousScore=num(previous);
 summary.scoreDelta=summary.balanced.score!==null&&num(previous)!==null?
  Number((summary.balanced.score-Number(previous)).toFixed(2)):null;
 const at=now(),id=modelId+"|"+meta.workloadkey+"|"+BENCH_VERSION;
 await db.query("INSERT INTO modelbenchmarkhistory(runid,modelid,profile,workloadkey,version,summary,createdat) VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(runid) DO NOTHING",
  [runId,modelId,profile,meta.workloadkey,BENCH_VERSION,JSON.stringify(summary),at]);
 await db.query("INSERT INTO modelbenchmarkaggregates(id,modelid,profile,version,runid,attempts,successes,scorerank,summary,updatedat) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT(id) DO UPDATE SET runid=excluded.runid,attempts=excluded.attempts,successes=excluded.successes,scorerank=excluded.scorerank,summary=excluded.summary,updatedat=excluded.updatedat",
  [id,modelId,profile,BENCH_VERSION,runId,summary.attempts,summary.successes,
  summary.balanced.score,JSON.stringify(summary),at]);
 return summary;
}
export async function leaderboard({profile="streaming",sort="balanced",limit=100,offset=0,onlyRanked=false,q="",concurrency=1,maxOutputTokens=128,protocol="chat"}={}){
 const db=await benchmarkDb();
 const checked=BENCH_PROFILES[profile]?profile:"streaming";
 const terms=["a.profile=$1","a.version=$2"],args=[checked,BENCH_VERSION];
 if(q){terms.push("LOWER(a.modelid) LIKE $"+(args.length+1));args.push("%"+String(q).toLowerCase().slice(0,100)+"%");}
 const where=terms.join(" AND ");
 const rows=await db.query("SELECT a.*,c.provider,c.model,c.enabled FROM modelbenchmarkaggregates a LEFT JOIN modelcatalog c ON c.id=a.modelid WHERE "+where+" ORDER BY a.updatedat DESC LIMIT 10000",args).then(resultRows);
 const allowed=["balanced","fastest","reliable","cheapest","quality","latency","tps"];
 const safeSort=allowed.includes(sort)?sort:"balanced";
 const target=workload({profile:checked,concurrency:Number(concurrency),maxOutputTokens:Number(maxOutputTokens),protocol});
 const parsed=rows.map(r=>{
  const summary=parse(r.summary);
  const measures=summary[safeSort]||summary.balanced||{};
  return {modelId:r.modelid,provider:r.provider,model:r.model,enabled:r.enabled,
   runId:r.runid,updatedAt:r.updatedat,...summary,
   score:measures.score??null,scoreStatus:measures.status||"unranked"};
 }).filter(r=>r.workloadKey===target);
 const filtered=onlyRanked?parsed.filter(r=>r.scoreStatus==="ranked"):parsed;
 const key=safeSort==="latency"?"latencyP95Ms":safeSort==="tps"?"outputTps":"score";
 filtered.sort((a,b)=>{
  const x=a[key],y=b[key];if(x==null)return 1;if(y==null)return -1;
  return (key==="outputTps"||key==="score"?y-x:x-y)||a.modelId.localeCompare(b.modelId);
 });
 const from=Math.max(0,Number(offset)||0),count=Math.min(250,Math.max(1,Number(limit)||100));
 return {rows:filtered.slice(from,from+count),total:filtered.length,profile:checked,
  sort:safeSort,workloadKey:target,version:BENCH_VERSION};
}
export async function benchmarkRunDetails(runId){
 const db=await benchmarkDb();
 const run=await db.query("SELECT * FROM modelbenchmarkruns WHERE id=$1",[runId]).then(firstRow);
 if(!run)return null;
 const meta=await db.query("SELECT * FROM modelbenchmarkrunmeta WHERE runid=$1",[runId]).then(firstRow);
 const samples=await readRunSamples(runId);
 const history=await db.query("SELECT summary,createdat FROM modelbenchmarkhistory WHERE modelid=$1 AND workloadkey=$2 ORDER BY createdat DESC LIMIT 12",
  [run.modelid,meta?.workloadkey||""]).then(resultRows);
 return {run,metadata:meta,samples,history:history.map(x=>({at:x.createdat,summary:parse(x.summary)})),
  summary:aggregateSamples(samples,{modelId:run.modelid,profile:run.profile})};
}
