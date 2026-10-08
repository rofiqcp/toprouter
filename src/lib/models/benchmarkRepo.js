import {modelDb} from "./modelControl.js";
import {aggregateSamples,BENCH_VERSION,BENCH_PROFILES} from "./benchmarkMetrics.js";
let init;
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
   "CREATE INDEX IF NOT EXISTS mba_profile_score ON modelbenchmarkaggregates(profile,scorerank,updatedat)"
  ])await db.exec(sql);
  return db;
 })().catch(e=>{init=null;throw e});
 return init;
}
const now=()=>new Date().toISOString();
const numeric=(x)=>typeof x==="number"&&Number.isFinite(x)?x:null;
export async function createBenchmarkRun({jobId,modelId,profile,repeats,maxOutputTokens,promptHash}){
 if(!BENCH_PROFILES[profile])throw Error("invalid benchmark profile");
 const db=await benchmarkDb(),id=jobId+":"+modelId+":"+profile,at=now();
 await db.run("INSERT INTO modelbenchmarkruns(id,jobid,modelid,profile,version,promptsha,repeats,maxoutputtokens,startedat,updatedat) VALUES(?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING",
 [id,jobId,modelId,profile,BENCH_VERSION,promptHash,repeats,maxOutputTokens,at,at]);
 return id;
}
export async function recordBenchmarkSample({runId,modelId,profile,index,result}){
 const db=await benchmarkDb();
 await db.run("INSERT INTO modelbenchmarksamples(id,runid,modelid,profile,sequence,ok,httpstatus,ttftms,e2ems,tpotms,outputtps,inputtokens,outputtokens,estimatedcostusd,qualitypass,errorcategory,stream,createdat) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING",
 [runId+":"+index,runId,modelId,profile,index,result.ok?1:0,result.status||null,
  numeric(result.ttftMs),numeric(result.e2eMs),numeric(result.tpotMs),numeric(result.outputTps),
  numeric(result.inputTokens),numeric(result.outputTokens),numeric(result.estimatedCostUsd),
  result.qualityPass===true?1:result.qualityPass===false?0:null,
  String(result.errorCategory||"").slice(0,40)||null,result.stream?1:0,now()]);
}
export async function readRunSamples(runId){
 const db=await benchmarkDb();
 const rows=await db.all("SELECT * FROM modelbenchmarksamples WHERE runid=? ORDER BY sequence",[runId]);
 return rows.map(x=>({
  ok:Boolean(x.ok),httpStatus:Number(x.httpstatus??x.httpStatus)||0,ttftMs:numeric(x.ttftms),
  e2eMs:numeric(x.e2ems),tpotMs:numeric(x.tpotms),outputTps:numeric(x.outputtps),
  inputTokens:numeric(x.inputtokens),outputTokens:numeric(x.outputtokens),
  estimatedCostUsd:numeric(x.estimatedcostusd),qualityPass:x.qualitypass===null?null:Boolean(x.qualitypass),
  errorCategory:x.errorcategory,stream:Boolean(x.stream)
 }));
}
export async function summarizeRun({runId,modelId,profile}){
 const samples=await readRunSamples(runId),summary=aggregateSamples(samples,{modelId,profile});
 const db=await benchmarkDb(),at=now(),id=modelId+"|"+profile+"|"+BENCH_VERSION;
 await db.run("INSERT INTO modelbenchmarkaggregates(id,modelid,profile,version,runid,attempts,successes,scorerank,summary,updatedat) VALUES(?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET runid=excluded.runid,attempts=excluded.attempts,successes=excluded.successes,scorerank=excluded.scorerank,summary=excluded.summary,updatedat=excluded.updatedat",
 [id,modelId,profile,BENCH_VERSION,runId,summary.attempts,summary.successes,
  summary.balanced.score,JSON.stringify(summary),at]);
 return summary;
}
export async function leaderboard({profile="streaming",sort="balanced",limit=100,offset=0,onlyRanked=false,q=""}={}){
 const db=await benchmarkDb();
 const checked=BENCH_PROFILES[profile]?profile:"streaming";
 const terms=["a.profile=?","a.version=?"],args=[checked,BENCH_VERSION];
 if(q){terms.push("LOWER(a.modelid) LIKE ?");args.push("%"+String(q).toLowerCase().slice(0,100)+"%");}
 const where=terms.join(" AND ");
 // A leaderboard must rank the entire comparable dataset before paging.
 // Sorting only the most recently updated 100 rows incorrectly hides leaders.
 const rows=await db.all("SELECT a.*,c.provider,c.model,c.enabled FROM modelbenchmarkaggregates a LEFT JOIN modelcatalog c ON c.id=a.modelid WHERE "+where+" ORDER BY a.updatedat DESC LIMIT 10000",args);
 const parsed=rows.map(r=>{
  let summary={};try{summary=typeof r.summary==="string"?JSON.parse(r.summary):r.summary||{}}catch{}
  return {modelId:r.modelid,provider:r.provider,model:r.model,enabled:r.enabled,
   runId:r.runid,updatedAt:r.updatedat,...summary,
   score:(summary[sort]||summary.balanced||{}).score,
   scoreStatus:(summary[sort]||summary.balanced||{}).status};
 });
 const filtered=onlyRanked?parsed.filter(r=>r.scoreStatus==="ranked"):parsed;
 const allowed=["balanced","fastest","reliable","cheapest","latency","tps"];
 const safeSort=allowed.includes(sort)?sort:"balanced";
 if(safeSort!==sort){
  for(const row of filtered){row.score=row.balanced?.score??null;row.scoreStatus=row.balanced?.status??"unranked";}
 }
 const key=safeSort==="latency"?"latencyP95Ms":safeSort==="tps"?"outputTps":"score";
 filtered.sort((a,b)=>{
  const x=a[key],y=b[key];if(x==null)return 1;if(y==null)return -1;
  return (key==="outputTps"||key==="score"?y-x:x-y)||a.modelId.localeCompare(b.modelId);
 });
 const from=Math.max(0,Number(offset)||0),count=Math.min(250,Math.max(1,Number(limit)||100));
 return {rows:filtered.slice(from,from+count),total:filtered.length,profile:checked,sort:safeSort,version:BENCH_VERSION};
}
export async function benchmarkRunDetails(runId){
 const db=await benchmarkDb();
 const run=await db.get("SELECT * FROM modelbenchmarkruns WHERE id=?",[runId]);
 if(!run)return null;
 const samples=await readRunSamples(runId);
 return {run,samples,summary:aggregateSamples(samples,{modelId:run.modelid,profile:run.profile})};
}
