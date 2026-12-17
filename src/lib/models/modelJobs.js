import { firstRow, resultRows, withTransaction } from "../db/queryResults.js";
import { randomUUID } from "node:crypto";
import {academicOptions} from "./academicCatalog.js";
import { modelDb } from "./modelControl.js";
const iso=()=>new Date().toISOString();
const parsed=v=>{try{return JSON.parse(v)}catch{return {}}};
const display=r=>r?{...r,options:parsed(r.options)}:null;
export async function createJob(type,options={}){
 if(!["import-all","test-all","benchmark-all","academic-benchmark","clear-imported","deactivate-all","activate-all"].includes(type))throw Error("Unknown job type");
 let safe={maxModels:type==="import-all"?10000:
   Math.max(1,Math.min(type==="benchmark-all"?40:10000,Number(options.maxModels)|| (type==="benchmark-all"?1:1000))),
  allowPaid:options.allowPaid===true};
 if(["test-all","benchmark-all"].includes(type)&&!safe.allowPaid)
  throw Error("Paid inference testing requires explicit confirmation");
 if(type==="academic-benchmark"){
  safe=academicOptions(options);
  const {prepareAcademic}=await import("./academicRepo.js");
  const plan=await prepareAcademic(options);
  if(!plan.installed)throw Error("EvalScope engine not installed");
  if(plan.unknownPrices&&!safe.allowUnknownPrice)throw Error("Some selected models have unknown pricing; explicit approval required");
 }
 if(type==="test-all"){
  // No unbounded paid Test All. Each dispatched request is durably reserved.
  const requests=Number(options.maxRequests);
  if(!Number.isSafeInteger(requests)||requests<1||requests>10000)
   throw Error("Test All requires explicit maxRequests between 1 and 10000");
  safe.maxRequests=requests;
  if(safe.maxModels>requests)
   throw Error("Requested models exceed paid request limit");
  const dollars=Number(options.maxEstimatedUsd);
  if(!Number.isFinite(dollars)||dollars<=0||dollars>100)
   throw Error("Test All requires a positive estimated USD ceiling (max 100)");
  safe.maxEstimatedUsd=dollars;
  safe.maxOutputTokens=Math.max(16,Math.min(1024,Number(options.maxOutputTokens)||256));
  safe.allowUnknownPrice=options.allowUnknownPrice===true;
 }
 if(type==="benchmark-all"){
  const {BENCH_PROFILES}=await import("./benchmarkMetrics.js");
  safe.profile=String(options.profile||"streaming");
  if(!BENCH_PROFILES[safe.profile])throw Error("Unsupported benchmark profile");
  safe.repeats=safe.profile==="suite"?20:Math.max(5,Math.min(50,Math.trunc(Number(options.repeats)||5)));
  safe.maxOutputTokens=Math.max(16,Math.min(256,Number(options.maxOutputTokens)||BENCH_PROFILES[safe.profile].maxOutputTokens));
  safe.maxRequests=Math.max(5,Math.min(1000,Math.trunc(Number(options.maxRequests)||20)));
  safe.maxEstimatedUsd=Math.max(0,Math.min(100,Number(options.maxEstimatedUsd)||3));
  const chosen=Array.isArray(options.modelIds)?options.modelIds:[];
  if(chosen.length>40||chosen.some(id=>typeof id!=="string"||id.length>300||!id.includes("/")))
   throw Error("Model selection must contain up to 40 provider/model identifiers");
  safe.modelIds=[...new Set(chosen)];
  if(safe.modelIds.length)safe.maxModels=safe.modelIds.length;
  safe.concurrency=[1,2,4].includes(Number(options.concurrency))?Number(options.concurrency):1;
  if(safe.maxModels*safe.repeats>safe.maxRequests)
   throw Error("Selected models x repeats exceeds maximum paid requests");
  safe.protocol=["chat","responses","anthropic","gemini"].includes(options.protocol)?options.protocol:"chat";
  if(["anthropic","gemini"].includes(safe.protocol)&&safe.profile==="streaming")
   throw Error("Native Anthropic/Gemini live streaming conformance is not yet supported by benchmark probes");
  if(safe.profile==="tool"&&safe.protocol!=="chat")
   throw Error("Tool calling benchmark requires the Chat Completions protocol");
  safe.seed=Math.max(0,Math.min(999999,Number(options.seed)||20261009));
  safe.dryRun=false;
 }

 const db=await modelDb();
 // Only one mutation job at a time. Delete/Import/Test must never race
 // and resurrect rows or test a catalog while it is being deleted.
 const prior=await db.query("SELECT id,type FROM modeljobs WHERE state IN ('queued','running','paused','pausing','cancelling') ORDER BY createdat LIMIT 1").then(firstRow);
 if(prior){
  if(prior.type===type){
   const earlier=await getJob(prior.id);
   if(JSON.stringify(earlier?.options)===JSON.stringify(safe))return {job:earlier,existing:true};
   throw Error("A model job of this type is active with different options; wait or cancel it first");
  }
  throw Error("Another model job is already active; wait or cancel it first");
 }
 const id=randomUUID(),at=iso();
 try {
  await db.query("INSERT INTO modeljobs(id,type,state,options,createdat,updatedat) VALUES($1,$2,'queued',$3,$4,$5)",
   [id,type,JSON.stringify(safe),at,at]);
 } catch(error){
  // A global UNIQUE constraint may reject even when the winning job is of another type.
  const existing=await db.query("SELECT id FROM modeljobs WHERE state IN ('queued','running','paused','pausing','cancelling') LIMIT 1").then(firstRow);
  if(existing){
   const priorJob=await getJob(existing.id);
   if(priorJob?.type===type&&JSON.stringify(priorJob?.options)===JSON.stringify(safe))return {job:priorJob,existing:true};
   throw Error("Another active model job conflicts; wait or cancel before retry");
  }
  throw error;
 }
 return {job:await getJob(id),existing:false};
}
export async function getJob(id,detail=false){
 const db=await modelDb(),row=await db.query("SELECT * FROM modeljobs WHERE id=$1",[id]).then(firstRow);
 if(!row)return null;
 const job=display(row);
 if(detail)job.items=await db.query("SELECT i.id,i.provider,i.modelid,i.state,i.latencyms,i.httpstatus,i.error,r.modelcount AS importedcount,r.source AS importsource FROM modeljobitems i LEFT JOIN modeljobimportresults r ON r.itemid=i.id WHERE i.jobid=$1 ORDER BY i.id LIMIT 200",[id]).then(resultRows);
 if(job.type==="import-all"){
  const aggregate=await db.query("SELECT COALESCE(SUM(modelcount),0) AS total FROM modeljobimportresults WHERE jobid=$1",[id]).then(firstRow);
  job.reportedModels=Number(aggregate?.total)||0;
 }
 return job;
}
export async function listJobs(){
 const db=await modelDb();
 const rows=(await db.query("SELECT * FROM modeljobs ORDER BY createdat DESC LIMIT 30").then(resultRows)).map(display);
 const imports=rows.filter(r=>r.type==="import-all");
 if(imports.length){
  const counts=await db.query("SELECT jobid,COALESCE(SUM(modelcount),0) AS n FROM modeljobimportresults WHERE jobid=ANY($1::text[]) GROUP BY jobid",[imports.map(x=>x.id)]).then(resultRows);
  const lookup=new Map(counts.map(x=>[x.jobid,Number(x.n)||0]));
  for(const job of imports)job.reportedModels=lookup.get(job.id)||0;
 }
 return rows;
}
export async function jobAction(id,action){
 const db=await modelDb();
 const m={cancel:{state:"cancelling",allowed:["queued","running","paused","pausing"]},
  pause:{state:"pausing",allowed:["queued","running"]},
  resume:{state:"queued",allowed:["paused"]}}[action];
 if(!m)throw Error("unsupported job action");
 const changed=await db.query("UPDATE modeljobs SET state=$1,updatedat=$2 WHERE id=$3 AND state=ANY($4::text[])",
 [m.state,iso(),id,m.allowed]);
 if(changed.rowCount!==1){
  const current=await getJob(id);
  const failure=Error(current?"Cannot "+action+" job in state "+current.state:"Job not found");
  failure.status=current?409:404;throw failure;
 }
 return getJob(id);
}
export async function acquireJob(owner){
 const db=await modelDb(),t=Date.now(),now=iso();
 const candidates=await db.query("SELECT id FROM modeljobs WHERE state='queued' OR (state IN ('running','pausing','cancelling') AND (leaseuntil IS NULL OR leaseuntil < $1)) ORDER BY createdat LIMIT 10",[String(t)]).then(resultRows);
 for(const r of candidates){
  const claimed=await db.query("UPDATE modeljobs SET state=CASE WHEN state IN ('pausing','cancelling') THEN state ELSE 'running' END,leaseowner=$1,leaseuntil=$2,updatedat=$3 WHERE id=$4 AND (state='queued' OR (state IN ('running','pausing','cancelling') AND (leaseuntil IS NULL OR leaseuntil < $5)))",
 [owner,String(t+120000),now,r.id,String(t)]);
  if(claimed.rowCount===1)return getJob(r.id);
 }
 return null;
}
export async function heartbeat(id,owner){
 const db=await modelDb();
 await db.query("UPDATE modeljobs SET leaseuntil=$1,updatedat=$2 WHERE id=$3 AND leaseowner=$4",
 [String(Date.now()+120000),iso(),id,owner]);
 return getJob(id);
}
export async function updateJob(id,owner,fields){
 const db=await modelDb(),allow=new Set(["state","total","completed","passed","failed","skipped","error"]);
 const keys=Object.keys(fields).filter(k=>allow.has(k));
 if(!keys.length)return;
 await db.query("UPDATE modeljobs SET "+keys.map((k,i)=>k+"=$"+(i+1)).join(",")+",updatedat=$"+(keys.length+1)+" WHERE id=$"+(keys.length+2)+" AND leaseowner=$"+(keys.length+3),
 [...keys.map(k=>fields[k]),iso(),id,owner]);
}
export async function saveImportResult(itemId,jobId,count,source="live"){
 const db=await modelDb();
 const safeCount=Math.max(0,Math.min(20000,Number(count)||0));
 await db.query("INSERT INTO modeljobimportresults(itemid,jobid,modelcount,source,updatedat) VALUES($1,$2,$3,$4,$5) ON CONFLICT(itemid) DO UPDATE SET modelcount=excluded.modelcount,source=excluded.source,updatedat=excluded.updatedat",
  [itemId,jobId,safeCount,source==="fallback"?"fallback":"live",iso()]);
}
export async function saveJobItem(jobid,item){
 const db=await modelDb();
 await db.query("INSERT INTO modeljobitems(id,jobid,provider,modelid,connectionid,state,updatedat) VALUES($1,$2,$3,$4,$5,'queued',$6) ON CONFLICT(id) DO NOTHING",
 [String(jobid+":"+item.id).slice(0,500),jobid,item.provider||null,item.modelid||null,item.connectionid||null,iso()]);
}
export async function nextJobItem(jobid){
 const db=await modelDb();
 return db.query("SELECT * FROM modeljobitems WHERE jobid=$1 AND state='queued' ORDER BY id LIMIT 1",[jobid]).then(firstRow);
}
export async function finishJobItem(id,{ok,skipped=false,latencyMs,status,error}={}){
 const db=await modelDb();
 await db.query("UPDATE modeljobitems SET state=$1,latencyms=$2,httpstatus=$3,error=$4,updatedat=$5 WHERE id=$6",
 [skipped?"skipped":ok?"success":"failed",Number.isFinite(latencyMs)?Math.round(latencyMs):null,status||null,
 String(error||"").replace(/(?:sk-|Bearer\s+)[\w-]{12,}/ig,"[redacted]").slice(0,220)||null,iso(),id]);
}

// Reserve BEFORE sending a paid Test All request. The job row update serializes
// concurrent worker dispatches on PostgreSQL; the SQLite adapter serializes tx.
export async function reserveTestDispatch(job,{modelId,reservedUsd,estimated}){
 const db=await modelDb(),at=iso();
 if(job.type!=="test-all")throw Error("Not a Test All job");
 return withTransaction(db, async tx=>{
  const lock=await tx.query("UPDATE modeljobs SET updatedat=$1 WHERE id=$2 AND state='running' AND leaseowner=$3",
    [at,job.id,job.leaseowner]);
  if(lock.rowCount!==1)return {ok:false,reason:"Job no longer owned or running"};
  const budget=await tx.query("SELECT COUNT(*) AS n,COALESCE(SUM(reservedusd),0) AS usd FROM modeljobdispatches WHERE jobid=$1",[job.id]).then(firstRow);
  if(Number(budget.n)>=job.options.maxRequests)return {ok:false,reason:"Test All request limit reached"};
  const amount=Number(reservedUsd);
  if(!estimated&&!job.options.allowUnknownPrice)return {ok:false,reason:"Missing model pricing (no paid request sent)"};
  if(estimated&&(!Number.isFinite(amount)||amount<0))return {ok:false,reason:"Invalid model price"};
  if(estimated&&Number(budget.usd)+amount>job.options.maxEstimatedUsd+1e-12)
   return {ok:false,reason:"Estimated USD ceiling reached"};
  await tx.query("INSERT INTO modeljobdispatches(id,jobid,modelid,reservedusd,estimated,createdat) VALUES($1,$2,$3,$4,$5,$6)",
   [randomUUID(),job.id,modelId,estimated?amount:null,estimated?1:0,at]);
  return {ok:true,requestNumber:Number(budget.n)+1};
 });
}
