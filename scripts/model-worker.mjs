import { firstRow, resultRows } from "../src/lib/db/queryResults.js";
// TopRouter durable sequential model worker. Run as a single separate PM2 process:
// node --import ./src/backend/register.mjs scripts/model-worker.mjs
import { randomUUID } from "node:crypto";
import { SignJWT } from "jose";
import { getProviderConnections } from "../src/lib/db/repos/connectionsRepo.js";
import { inferCatalogModelKind } from "../src/shared/utils/modelTestResult.js";
import { modelDb,saveCatalogBatch,saveCatalogTest,deleteCatalog } from "../src/lib/models/modelControl.js";
import {uniqueCatalogQuery,resolveCatalogSelection} from "../src/lib/models/catalogIdentity.js";
import { acquireJob,heartbeat,updateJob,saveJobItem,saveImportResult,nextJobItem,finishJobItem,createJob,reserveTestDispatch } from "../src/lib/models/modelJobs.js";
import {getPricingForModel} from "../src/lib/db/repos/pricingRepo.js";
import {claimDueMaintenance,retryFailedMaintenanceClaim} from "../src/lib/models/modelMaintenance.js";
import {createHash} from "node:crypto";
import {BENCH_PROFILES} from "../src/lib/models/benchmarkMetrics.js";
import {SUITE_TASKS,SUITE_VERSION} from "../src/lib/models/benchmarkSuite.js";
import {QUALITY_TASKS,QUALITY_SUITE_VERSION} from "../src/lib/models/benchmarkQuality.js";
import {createBenchmarkRun,recordBenchmarkSample,recordBenchmarkBatch,readRunSamples,summarizeRun,benchmarkDb} from "../src/lib/models/benchmarkRepo.js";

import {runAcademicModel} from "../src/lib/models/academicRunner.js";
const workerId="model-worker-"+randomUUID();
const BASE=process.env.TOPROUTER_WORKER_BASE_URL||"http://127.0.0.1:20128";
if(!/^http:\/\/(?:127\.0\.0\.1|localhost):\d{2,5}$/.test(BASE)) {
 throw new Error("Worker base URL must be a numeric port on loopback");
}
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function cookie(){
 if(!process.env.JWT_SECRET)throw Error("Worker JWT_SECRET not set");
 const signed=await new SignJWT({authenticated:true,modelWorker:true})
  .setProtectedHeader({alg:"HS256"}).setIssuedAt().setExpirationTime("5m")
  .sign(new TextEncoder().encode(process.env.JWT_SECRET));
 return "auth_token="+signed;
}
async function local(path,method="GET",payload=null){
 const response=await fetch(BASE+path,{method,headers:{"Cookie":await cookie(),
  ...(payload?{"Content-Type":"application/json"}:{})},body:payload?JSON.stringify(payload):undefined,
  signal:AbortSignal.timeout(method==="POST"?40000:17000),cache:"no-store"});
 const data=await response.json().catch(()=>({}));
 if(!response.ok)throw Error("Local gateway "+path.split("?")[0]+" HTTP "+response.status);
 return data;
}
// Synchronize routable aliases advertised by the gateway, not merely models
// imported from individual provider accounts. Preserve all existing catalog state.
async function syncGatewayCatalog(){
 const response=await fetch(BASE+"/v1/models",{signal:AbortSignal.timeout(20000),cache:"no-store"});
 if(!response.ok)throw Error("Gateway catalog HTTP "+response.status);
 const data=await response.json(),items=Array.isArray(data.data)?data.data:[];
 if(!items.length)throw Error("Empty gateway catalog");
 const db=await modelDb(),known=new Set((await db.query("SELECT id FROM modelcatalog").then(resultRows)).map(x=>x.id));
 const rows=new Map();
 for(const item of items){
  const id=String(item.id||""),sep=id.indexOf("/");
  if(sep<1||sep>100||id.length>300||id.length-sep-1>240||item.owned_by==="combo")continue;
  const provider=id.slice(0,sep).toLowerCase(),model=id.slice(sep+1);
  const key=provider+"/"+model;
  if(known.has(key)||rows.has(key))continue;
  const cap=item.capabilities||{};
  // The gateway can advertise default chat capabilities even for embedding
  // models. Exclude recognizable non-chat families; do not infer availability.
  if(inferCatalogModelKind(item)!=="llm"||cap.imageOutput||cap.audioOutput||
   /(?:^|[\/._-])(?:embed(?:ding|dings)?|rerank(?:er)?|whisper|tts|stt|text-to-image|image-gen|video-gen|content-safety)(?:$|[\/._:-])/i.test(model))continue;
  rows.set(key,[key,provider,model,"llm",String(item.name||model).slice(0,250),"gateway",new Date().toISOString()]);
 }
 const values=[...rows.values()];
 for(let i=0;i<values.length;i+=60){
  const chunk=values.slice(i,i+60);
  await db.query("INSERT INTO modelcatalog(id,provider,model,kind,name,source,enabled,lastseen) VALUES "+
    chunk.map((_,i)=>"("+Array.from({length:6},(_,j)=>"$"+(i*7+j+1)).join(",")+",1,$"+(i*7+7)+")").join(",")+" ON CONFLICT(id) DO NOTHING",chunk.flat());
 }
 console.log("[model-worker] Gateway catalog",items.length,"advertised,",values.length,"new chat candidates");
}
async function initialize(job){
 if(job.total>0)return;
 const options=job.options||{},limit=options.maxModels||1000,db=await modelDb();
 let list=[];
 if(job.type==="import-all"){
  const conns=(await getProviderConnections()).filter(c=>c.isActive!==false);
  for(const c of conns){
   // Each account can advertise a different subset of models; SQL upsert
   // deduplicates the resulting provider/model catalog.
   list.push({id:c.id,provider:c.provider,connectionid:c.id});
  }
 } else if(job.type==="test-all"||job.type==="benchmark-all"||job.type==="academic-benchmark"){
  const selected=["benchmark-all","academic-benchmark"].includes(job.type)?(job.options.modelIds||[]):[];
  if(selected.length){
   list=(await resolveCatalogSelection(db,selected)).filter(row=>row.enabled===1&&row.kind==="llm").map(row=>({modelid:row.id,provider:row.provider}));
   if(list.length!==selected.length)throw Error("Selected benchmark model missing, disabled or not text/LLM");
   // Selection resolver preserves the original requested order.
  }else{
   const projection=await uniqueCatalogQuery();
   list=await db.query(projection.sql+"SELECT id AS modelid,provider FROM unique_catalog WHERE enabled=1 AND kind='llm' ORDER BY provider,model,id LIMIT $4",[...projection.params,Math.trunc(limit)]).then(resultRows);
  }
 } else {
  list=[{id:job.type,provider:"catalog"}];
 }
 list=list.slice(0,limit);
 for(const item of list)await saveJobItem(job.id,{...item,id:item.id||item.modelid});
 await updateJob(job.id,workerId,{total:list.length});
}
async function processItem(job,item){
 if(["clear-imported","deactivate-all","activate-all"].includes(job.type)){
  await deleteCatalog(job.type);
  return {ok:true};
 }
 if(job.type==="import-all"){
  // PG adapter normalizes connectionid -> connectionId; SQLite retains lowercase.
  const connectionId=item.connectionId||item.connectionid;
  if(!connectionId)throw Error("Model import item missing connectionId");
  let data;
  for(let attempt=0;attempt<3;attempt++){
   try{data=await local("/api/providers/"+encodeURIComponent(connectionId)+"/models");break;}
   catch(error){
    const transient=/HTTP (?:408|429|500|502|503|504)(?:\b|$)/.test(String(error.message||""));
    if(!transient||attempt===2)throw error;
    // Metadata discovery is repeatable, but credential 401/403, missing
    // provider resolvers 404 and bad configuration 400 are never retried.
    await sleep(400*Math.pow(2,attempt));
   }
  }
  const models=Array.isArray(data.models)?data.models:[];
  const count=await saveCatalogBatch(item.provider,models.map(m=>{
   if(typeof m==="string")return {id:m,kind:"llm"};
   return {...m,kind:inferCatalogModelKind(m||{})};
  }));
  await saveImportResult(item.id,job.id,count,/static|falling back/i.test(data.warning||"")?"fallback":"live");
  return {ok:count>0,count,error:count?"":"Provider returned an empty model catalog"};
 }
 if(job.type==="academic-benchmark")return runAcademicModel(job,item,workerId);
 if(job.type==="benchmark-all"){
  const {profile,repeats,maxOutputTokens,maxEstimatedUsd}=job.options;
  const selected=BENCH_PROFILES[profile];
  const runId=await createBenchmarkRun({jobId:job.id,modelId:item.modelid,
    profile,repeats,maxOutputTokens,
    promptHash:createHash("sha256").update(profile==="quality"?
      QUALITY_SUITE_VERSION+":"+QUALITY_TASKS.map(x=>x.prompt).join("|"):profile==="suite"?SUITE_VERSION+":"+SUITE_TASKS.map(x=>x.prompt).join("|"):selected.prompt).digest("hex"),
    concurrency:profile==="stability"?(job.options.concurrency||1):1,
    seed:job.options.seed,protocol:job.options.protocol||"chat"});
  const existing=await readRunSamples(runId);
  const db=await benchmarkDb();
  const jobSpend=async()=>db.query("SELECT COALESCE(SUM(estimatedcostusd),0) AS spent,COUNT(*) AS attempts,COUNT(estimatedcostusd) AS priced FROM modelbenchmarksamples WHERE runid LIKE $1",[job.id+":%"]).then(firstRow);
  // Stop before dispatch if *estimated* spent across every model in this job
  // meets the approved ceiling. Unknown usage/pricing cannot guarantee USD.
  const parallel=profile==="stability"?(job.options.concurrency||1):1;
  const approved=job.options.maxRequests;
  for(let index=existing.length;index<repeats;){
   const spent=await jobSpend();
   if(Number(spent.spent)>=maxEstimatedUsd){
    await summarizeRun({runId,modelId:item.modelid,profile});
    return {ok:false,error:"Estimated benchmark USD ceiling reached; model stopped"};
   }
   if(Number(spent.attempts)>=approved){
    await summarizeRun({runId,modelId:item.modelid,profile});
    return {ok:false,error:"Benchmark request ceiling reached"};
   }
   const batch=Array.from({length:Math.min(parallel,repeats-index,approved-Number(spent.attempts))},
    (_,offset)=>index+offset);
   const batchStart=performance.now();
   const measurements=await Promise.all(batch.map(async number=>{
    let result;
    try{result=await local("/api/benchmark/probe","POST",{
       model:item.modelid,profile,maxOutputTokens,protocol:job.options.protocol||"chat",
       caseId:profile==="quality"?(number+(job.options.seed||0))%QUALITY_TASKS.length:profile==="suite"?number%SUITE_TASKS.length:undefined
     });}
    catch(error){result={ok:false,status:0,stream:selected.stream,errorCategory:"probe-transport",error:String(error.message||error).slice(0,120)};}
    await recordBenchmarkSample({runId,modelId:item.modelid,profile,index:number,result});
    return result;
   }));
   await recordBenchmarkBatch({runId,index,concurrency:parallel,samples:measurements,
    elapsedMs:performance.now()-batchStart});
   index+=batch.length;
   // Honor Pause/Cancel at the next safe batch boundary. Already dispatched
   // probes have completed and been checkpointed; never abandon/replay a paid call.
   const latest=await heartbeat(job.id,workerId);
   if(latest?.state==="pausing"||latest?.state==="cancelling")
    return {deferred:true,operation:latest.state};
   if(latest?.leaseowner!==workerId)
    return {deferred:true,operation:"lease-lost"};
   await sleep(200);
  }
  const summary=await summarizeRun({runId,modelId:item.modelid,profile});
  return {ok:summary.successes>0,latencyMs:summary.latencyP50Ms,
   status:summary.successes>0?200:503,error:summary.successes>0?null:"No successful benchmark responses"};
 }
 if(job.type==="test-all"){
  const parts=String(item.modelid).split("/"),provider=parts.shift(),model=parts.join("/");
  const card=await getPricingForModel(provider,model).catch(()=>null);
  const inPrice=Number(card?.input),outPrice=Number(card?.output);
  const priced=card?.input!=null&&card?.output!=null&&Number.isFinite(inPrice)&&Number.isFinite(outPrice)&&inPrice>=0&&outPrice>=0;
  // Estimated ceiling from configured prices, not a guaranteed invoice.
  const estimate=priced?(512*inPrice+job.options.maxOutputTokens*outPrice)/1_000_000:null;
  const reservation=await reserveTestDispatch(job,{modelId:item.modelid,reservedUsd:estimate,estimated:priced});
  if(!reservation.ok){
   // A model never contacted is SKIPPED, not a failed connectivity test.
   return {skipped:true,error:"Not dispatched: "+reservation.reason};
  }
  const started=Date.now();
  const data=await local("/api/models/test","POST",{model:item.modelid,kind:"llm",
    maxOutputTokens:job.options.maxOutputTokens});
  const latencyMs=Number(data.latencyMs)||Date.now()-started;
  await saveCatalogTest(item.modelid,{...data,latencyMs});
  return {ok:data.ok===true,latencyMs,status:data.status,
    error:data.ok?null:String(data.error||"No valid response").slice(0,150)};
 }
 throw Error("Unknown operation");
}
async function execute(job){
 try{
  if(job.state==="cancelling"){await updateJob(job.id,workerId,{state:"cancelled"});return;}
  if(job.state==="pausing"){await updateJob(job.id,workerId,{state:"paused"});return;}
  await initialize(job);
  if(job.type==="import-all"){
   // A crashed metadata-only provider-list request is safe to retry:
   // catalog UPSERT preserves manual activation and previous test results.
   // Never perform this replay for paid Test All.
   const db=await modelDb();
   await db.query("UPDATE modeljobitems SET state='queued',updatedat=$1 WHERE jobid=$2 AND state='running'",
    [new Date().toISOString(),job.id]);
  }
  while(true){
   const fresh=await heartbeat(job.id,workerId);
   if(fresh?.state==="cancelling"){await updateJob(job.id,workerId,{state:"cancelled"});return;}
   if(fresh?.state==="pausing"){await updateJob(job.id,workerId,{state:"paused"});return;}
   if(fresh?.leaseowner!==workerId)return;
   const item=await nextJobItem(job.id);
   if(!item)break;
   // Each item starts in 'running' before network I/O. If the worker dies after
   // dispatching paid inference, we will not silently repeat a billed request.
   const db=await modelDb();
   await db.query("UPDATE modeljobitems SET state='running',updatedat=$1 WHERE id=$2 AND state='queued'",
    [new Date().toISOString(),item.id]);
   let result;
   const attemptStarted=Date.now();
   try{result=await processItem(job,item);}
   catch(error){
    const message=String(error.message||error).slice(0,180);
    result={ok:false,error:message};
    // A transport failure/500 is still a performed Test All attempt.
    // Persist it on modelcatalog so a browser reload cannot show "Not tested".
    if(job.type==="test-all"&&item.modelid){
     await saveCatalogTest(item.modelid,{ok:false,latencyMs:Date.now()-attemptStarted,
      error:"Test transport failed: "+message}).catch(err=>{
       console.error("[model-worker] Failed to persist test status:",String(err.message).slice(0,100));
       throw err;
      });
    }
   }
   if(result?.deferred){
    // Paused work becomes queued, but readRunSamples skips completed paid calls
    // after Resume. Cancelled work stays stopped; it is never re-enqueued.
    if(result.operation==="pausing"){
     await db.query("UPDATE modeljobitems SET state='queued',updatedat=$1 WHERE id=$2",
      [new Date().toISOString(),item.id]);
     await updateJob(job.id,workerId,{state:"paused"});
    }else if(result.operation==="cancelling"){
     await db.query("UPDATE modeljobitems SET state='failed',error='Cancelled by operator',updatedat=$1 WHERE id=$2",
      [new Date().toISOString(),item.id]);
     await updateJob(job.id,workerId,{state:"cancelled"});
    }
    return;
   }
   await finishJobItem(item.id,result);
   const totals=await db.query("SELECT COUNT(*) AS total,SUM(CASE WHEN state='success' THEN 1 ELSE 0 END) AS passed,SUM(CASE WHEN state='failed' THEN 1 ELSE 0 END) AS failed,SUM(CASE WHEN state='skipped' THEN 1 ELSE 0 END) AS skipped FROM modeljobitems WHERE jobid=$1",[job.id]).then(firstRow);
   await updateJob(job.id,workerId,{completed:Number(totals.passed||0)+Number(totals.failed||0)+Number(totals.skipped||0),
    passed:Number(totals.passed||0),failed:Number(totals.failed||0),skipped:Number(totals.skipped||0)});
   await sleep(job.type==="test-all"?500:200);
  }
  const db=await modelDb();
  const remaining=await db.query("SELECT COUNT(*) AS total FROM modeljobitems WHERE jobid=$1 AND state='running'",[job.id]).then(firstRow);
  // A dispatched call interrupted by a crash is uncertain, not re-tried.
  if(Number(remaining.total)>0) {
   await db.query("UPDATE modeljobitems SET state='failed',error='Interrupted while in flight; manual retry required',updatedat=$1 WHERE jobid=$2 AND state='running'",[new Date().toISOString(),job.id]);
  }
  if(job.type==="import-all")await syncGatewayCatalog().catch(e=>console.warn("[model-worker] Gateway catalog refresh:",String(e.message).slice(0,120)));
  const counts=await db.query("SELECT COUNT(*) AS total,SUM(CASE WHEN state='success' THEN 1 ELSE 0 END) AS passed,SUM(CASE WHEN state='failed' THEN 1 ELSE 0 END) AS failed,SUM(CASE WHEN state='skipped' THEN 1 ELSE 0 END) AS skipped FROM modeljobitems WHERE jobid=$1",[job.id]).then(firstRow);
  await updateJob(job.id,workerId,{state:Number(counts.failed||0)||Number(counts.skipped||0)?"completed_with_errors":"completed",
   total:Number(counts.total||0),completed:Number(counts.total||0),
   passed:Number(counts.passed||0),failed:Number(counts.failed||0),skipped:Number(counts.skipped||0)});
 }catch(error){
  console.error("[model-worker] Job",job.id,"failed:",String(error.message||error).slice(0,180));
  await updateJob(job.id,workerId,{state:"failed",error:String(error.message||error).slice(0,180)}).catch(()=>{});
 }
}
async function main(){
 console.log("[model-worker] Starting",workerId.slice(0,21));
 await modelDb();
 await syncGatewayCatalog().catch(e=>console.warn("[model-worker] Gateway catalog refresh:",String(e.message).slice(0,120)));
 let nextScheduleCheck=0;
 while(true){
  try{
   if(Date.now()>=nextScheduleCheck){
    nextScheduleCheck=Date.now()+60000;
    if(await claimDueMaintenance()){
     try{
      await createJob("import-all",{maxModels:10000});
      console.log("[model-worker] User-enabled catalog refresh queued; no paid inference");
     }catch(error){
      await retryFailedMaintenanceClaim();
      throw error;
     }
    }
   }
   const job=await acquireJob(workerId);
   if(job)await execute(job);else await sleep(2000);
  }catch(error){console.error("[model-worker]",String(error.message||error).slice(0,180));await sleep(5000);}
 }
}
main().catch(error=>{console.error("[model-worker] fatal",error);process.exit(1);});
