import http from "node:http";
import {spawn} from "node:child_process";
import {randomBytes,createHash} from "node:crypto";
import {mkdir} from "node:fs/promises";
import path from "node:path";
import {getInternalHeaders} from "../../app/api/models/test/ping.js";
import {getPricingForModel} from "../db/repos/pricingRepo.js";
import {heartbeat} from "./modelJobs.js";
import {ACADEMIC_BY_ID,ENGINE_REVISION} from "./academicCatalog.js";
import {PYTHON,beginAcademicRun,finishAcademicRun,reserveAcademic,knownPrice} from "./academicRepo.js";
const ROOT="/home/sirobo/benchmark/results";
const BASE=process.env.TOPROUTER_WORKER_BASE_URL||"http://127.0.0.1:20128";
const safeBase=/^http:\/\/(?:127\.0\.0\.1|localhost):\d{2,5}$/.test(BASE);
const wait=ms=>new Promise(r=>setTimeout(r,ms));
function reply(res,status,body){if(!res.headersSent)res.writeHead(status,{"Content-Type":"application/json"});res.end(JSON.stringify(body))}
function failure(res,status,message){reply(res,status,{error:{message,type:"benchmark_guard"}})}
async function body(req){
 const chunks=[];let n=0;for await(const b of req){n+=b.length;if(n>24*1024*1024)throw Error("Request body exceeds 24 MiB");chunks.push(b)}
 return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}
function safeChildEnv(){
 const allowed=["PATH","HOME","USER","LANG","LC_ALL","SSL_CERT_FILE","SSL_CERT_DIR","HTTP_PROXY","HTTPS_PROXY","NO_PROXY","http_proxy","https_proxy","no_proxy","HF_ENDPOINT","HF_HOME","MODELSCOPE_CACHE"];
 const env=Object.fromEntries(allowed.filter(k=>process.env[k]).map(k=>[k,process.env[k]]));
 env.PYTHONUNBUFFERED="1";env.TOKENIZERS_PARALLELISM="false";env.CUDA_VISIBLE_DEVICES="";env.OMP_NUM_THREADS="2";
 env.PATH="/usr/local/bin:/usr/bin:/bin:"+(env.PATH||"");
 env.NO_PROXY=[env.NO_PROXY,"127.0.0.1","localhost"].filter(Boolean).join(",");
 return env;
}
async function evaluateOne(job,model,dataset,id,workerId){
 if(!safeBase)throw Error("Invalid gateway target");
 const options=job.options,config=ACADEMIC_BY_ID[dataset],maxPerRun=options.samples*config.subsets;
 const [provider,...parts]=model.split("/"),price=await getPricingForModel(provider,parts.join("/")).catch(()=>null);
 const priced=knownPrice(price);
 if(!priced&&!options.allowUnknownPrice)throw Error("Model pricing not authorized");
 const key=randomBytes(24).toString("hex"),headers=await getInternalHeaders();
 let requests=0,successful=0,failed=0,blocked=null,stopped=null,usageIn=0,usageOut=0,spent=0;
 let pending=0;const latencies=[],statuses={};
 const server=http.createServer(async(req,res)=>{
  try{
   if(req.method!=="POST"||req.url!=="/v1/chat/completions"||req.headers.authorization!=="Bearer "+key)return failure(res,403,"Not allowed");
   const payload=await body(req);
   if(payload.model!==model||!Array.isArray(payload.messages))return failure(res,400,"Unexpected model or request");
   if(stopped||requests+pending>=maxPerRun){blocked=stopped||"Per-dataset request cap reached";return failure(res,429,blocked)}
   pending++;
   const estimatedInput=Buffer.byteLength(JSON.stringify(payload.messages)+JSON.stringify(payload.tools||[]),"utf8")+64;
   const estimate=priced?(estimatedInput*Number(price.input)+options.maxOutputTokens*Number(price.output))/1e6:null;
   let reservation;try{reservation=await reserveAcademic(job,model,estimate,priced)}finally{pending--}
   if(!reservation.ok){blocked=reservation.reason;return failure(res,429,blocked)}
   requests++;if(priced)spent+=estimate;
   const started=Date.now();
   payload.max_tokens=options.maxOutputTokens;delete payload.max_completion_tokens;payload.n=1;payload.stream=false;
   const response=await fetch(BASE+"/api/v1/chat/completions",{method:"POST",headers,body:JSON.stringify(payload),signal:AbortSignal.timeout(125000)});
   const raw=await response.text(),latency=Date.now()-started;latencies.push(latency);
   statuses[response.status]=(statuses[response.status]||0)+1;
   if(response.ok){try{const data=JSON.parse(raw);if(!data.error&&Array.isArray(data.choices)&&data.choices.length){successful++;usageIn+=Number(data.usage?.prompt_tokens)||0;usageOut+=Number(data.usage?.completion_tokens)||0}else failed++}catch{failed++}}else failed++;
   res.writeHead(response.status,{"Content-Type":"application/json"});res.end(raw);
  }catch(e){failed++;failure(res,502,e.name==="TimeoutError"?"Gateway timeout":"Benchmark gateway request failed")}
 });
 await new Promise((resolve,reject)=>{server.once("error",reject);server.listen(0,"127.0.0.1",resolve)});
 const workDir=path.join(ROOT,job.id,createHash("sha256").update(model).digest("hex").slice(0,24),dataset);
 await mkdir(workDir,{recursive:true,mode:0o700});
 const cfg={dataset,model,apiUrl:"http://127.0.0.1:"+server.address().port+"/v1",apiKey:key,workDir,
   samples:options.samples,concurrency:options.concurrency,maxOutputTokens:options.maxOutputTokens,seed:options.seed};
 let child,output="",stderr="",exitCode=null,timer,deadline,exitSignal;
 try{
  child=spawn(PYTHON,[path.resolve("scripts/academic-eval.py")],{cwd:process.cwd(),env:safeChildEnv(),stdio:["pipe","pipe","pipe"]});
  child.stdout.on("data",chunk=>{output=(output+chunk.toString()).slice(-200000)});
  child.stderr.on("data",chunk=>{stderr=(stderr+chunk.toString()).slice(-5000)});
  child.stdin.on("error",()=>{});child.stdin.end(JSON.stringify(cfg));
  let checking=false;
  timer=setInterval(async()=>{if(checking)return;checking=true;try{
   const fresh=await heartbeat(job.id,workerId);
   if(!fresh||fresh.leaseowner!==workerId||fresh.state!=="running"){
    stopped=fresh?.state||"lease-lost";child.kill("SIGTERM");
   }
  }catch{stopped="lease-lost";child.kill("SIGTERM")}finally{checking=false}},8000);
  // Dataset downloads and inference are bounded; no unbounded child processes.
  deadline=setTimeout(()=>{stopped="evaluation deadline exceeded";child.kill("SIGTERM")},Math.min(6*3600000,Math.max(30*60000,maxPerRun*150000)));
  const completion=await new Promise((resolve,reject)=>{child.once("error",reject);child.once("exit",(code,signal)=>resolve({code,signal}))});
  exitCode=completion.code;exitSignal=completion.signal;
 }finally{
  clearInterval(timer);clearTimeout(deadline);stopped=stopped||null;
  server.closeAllConnections?.();await new Promise(resolve=>server.close(resolve));
 }
 const marker=output.split("\n").reverse().find(x=>x.startsWith("TOPROUTER_EVAL_RESULT "));
 let report=null;try{if(marker)report=JSON.parse(marker.slice("TOPROUTER_EVAL_RESULT ".length))}catch{}
 const stats={requests,successful,failed,blocked,usageInput:usageIn,usageOutput:usageOut,estimatedReservedUsd:priced?Number(spent.toFixed(8)):null,httpStatuses:statuses,
  latencyMeanMs:latencies.length?Math.round(latencies.reduce((a,b)=>a+b,0)/latencies.length):null};
 if(report){report={...report,engineRevision:ENGINE_REVISION,stats,artifactRef:job.id+"/"+createHash("sha256").update(model).digest("hex").slice(0,24)+"/"+dataset}}
 const validScore=report&&typeof report.score==="number"&&Number.isFinite(report.score)&&report.score>=0&&report.score<=1;
 const complete=exitCode===0&&validScore&&!blocked&&!stopped&&report.num>0&&report.execution?.incomplete!==true&&Number(report.execution?.errored||0)===0&&successful===requests&&requests>0;
 const error=complete?null:stopped||blocked||(report?"Incomplete evaluation or missing primary metric":(stderr.match(/(?:Error|Exception):[^\n]*/g)||[]).at(-1)||"EvalScope ended without a valid report ("+(exitCode??exitSignal)+")");
 await finishAcademicRun(id,{state:complete?"completed":report?"partial":stopped?"interrupted":"failed",score:complete?report.score:null,report:report||{engineRevision:ENGINE_REVISION,stats},requests,error});
 return {ok:complete,error,stopped};
}
export async function runAcademicModel(job,item,workerId){
 let passed=0;const errors=[];
 for(const dataset of job.options.datasets){
  const fresh=await heartbeat(job.id,workerId);
  if(fresh?.state!=="running"||fresh?.leaseowner!==workerId)return {deferred:true,operation:fresh?.state||"lease-lost"};
  const {id,created,row}=await beginAcademicRun(job,item.modelid,dataset);
  if(!created){if(row.state==="completed")passed++;else {errors.push(dataset+": previous interrupted/failed run not replayed");if(row.state==="running")await finishAcademicRun(id,{state:"interrupted",error:"Previous worker interrupted; not replayed"})}continue}
  try{
   const result=await evaluateOne(job,item.modelid,dataset,id,workerId);
   if(result.ok)passed++;else errors.push(dataset+": "+result.error);
   if(["pausing","cancelling","lease-lost"].includes(result.stopped))return {deferred:true,operation:result.stopped};
  }catch(e){const message=String(e.message||e).slice(0,180);errors.push(dataset+": "+message);await finishAcademicRun(id,{state:"failed",error:message})}
  await wait(100);
 }
 return {ok:passed===job.options.datasets.length,error:errors.length?errors.join("; ").slice(0,200):null};
}
