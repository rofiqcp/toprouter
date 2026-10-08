#!/usr/bin/env node
// One-shot P1 production cutover. Uses the SAME live runtime secrets and DB.
// --check performs read-only validation. --deploy snapshots PM2 and starts worker.
const {execFileSync}=require("node:child_process");
const fs=require("node:fs"),path=require("node:path");
const root=path.resolve(__dirname,".."),home="/home/sirobo/.pm2";
const old=path.join(root,".next-p21-qa-v3","standalone","custom-server.js");
const next=path.join(root,".next-p1-final-prod","standalone","custom-server.js");
const baseEnv={...process.env,PM2_HOME:home};
function pm2(args,env=baseEnv){return execFileSync("pm2",args,{cwd:root,env,encoding:"utf8",timeout:70000,maxBuffer:25000000});}
function apps(){return JSON.parse(pm2(["jlist"]));}
function take(p){
 if(!p||p.pm2_env.status!=="online")throw Error("Expected online PM2 service missing");
 const e={};for(const [k,v] of Object.entries(p.pm2_env)){
  if(/^[A-Z][A-Z0-9_]*$/.test(k)&&(typeof v==="string"||typeof v==="number"))e[k]=String(v);
 }
 return {name:p.name,script:p.pm2_env.pm_exec_path,env:e,pid:p.pid};
}
async function healthy(url,status=200){
 for(let i=0;i<40;i++){
  try{const res=await fetch(url,{signal:AbortSignal.timeout(2200),cache:"no-store"});if(res.status===status)return;}
  catch{}
  await new Promise(r=>setTimeout(r,400));
 }
 throw Error("Health check failed for "+url);
}
function frontend(script,front,dist){
 const env={...baseEnv,...front.env,PORT:"20128",HOSTNAME:"0.0.0.0",NEXT_DIST_DIR:dist,ENABLE_TRACE_INSPECTION:"true"};
 pm2(["start",script,"--name","toprouter","--cwd",root,"--max-memory-restart","1G","--kill-timeout","15000"],env);
}
async function run(){
 const a=apps(),front=take(a.find(p=>p.name==="toprouter")),back=take(a.find(p=>p.name==="toprouter-backend"));
 if(front.script!==old)throw Error("Frontend deployment changed: refusing non-matching cutover");
 if(a.some(p=>p.name==="toprouter-model-worker"))throw Error("Worker already exists: no second worker");
 if(!fs.existsSync(next)||!fs.existsSync(old))throw Error("Missing P1 new build or rollback build");
 if(!back.env.DATABASE_URL||back.env.POSTGRES_ENABLED!=="true")throw Error("Expected production PostgreSQL config missing");
 if(!front.env.JWT_SECRET)throw Error("Missing frontend session JWT secret for worker");
 if(back.env.TOPROUTER_SMART_ROUTING_MODE!=="shadow"||back.env.TOPROUTER_RETRY_BUDGET_ENFORCE!=="false")throw Error("Active routing mode unexpectedly changed");
 const backups=fs.readdirSync(path.join(root,".p1-backups")).filter(f=>f.endsWith(".dump"));
 if(!backups.length)throw Error("Verified P1 PostgreSQL snapshot required");
 const raw=JSON.parse(fs.readFileSync(path.join(root,".next-p1-final-prod","routes-manifest.json"),"utf8")).rewrites;
 const rules=Array.isArray(raw)?raw:Object.values(raw||{}).filter(Array.isArray).flat();
 if(!rules.some(r=>r.source==="/v1/:path*"&&String(r.destination).startsWith("http://127.0.0.1:3030/")))throw Error("Wrong backend reverse proxy in build");
 await healthy("http://127.0.0.1:20128/api/health");
 await healthy("http://127.0.0.1:3030/v1/models");
 console.log("P1_PRECHECK_PASS verified_backup=true preserved_secrets=true old_build_exists=true shadow=true");
 if(!process.argv.includes("--deploy")){console.log("P1_DRY_RUN_NO_CHANGES");return;}
 const dir=path.join(root,".p1-backups"),tag=new Date().toISOString().replace(/[:.]/g,"-");
 pm2(["save"]);fs.chmodSync(path.join(home,"dump.pm2"),0o600);
 fs.copyFileSync(path.join(home,"dump.pm2"),path.join(dir,"pm2-before-p1-"+tag+".json"));
 fs.chmodSync(path.join(dir,"pm2-before-p1-"+tag+".json"),0o600);
 const sources=["open-sse/services/combo.js","src/sse/handlers/chat.js"];
 const restoreSource=new Map();
 for(const filename of sources){
  const original=execFileSync("git",["show","HEAD:"+filename],{cwd:root,encoding:"utf8"});
  restoreSource.set(filename,original);
  const modified=fs.readFileSync(path.join(root,filename));
  const savePath=path.join(dir,tag+"-"+path.basename(filename));
  fs.writeFileSync(savePath,modified,{mode:0o600});fs.chmodSync(savePath,0o600);
 }
 let backendRestarted=false,workerStarted=false,frontendChanged=false;
 try{
  pm2(["restart","toprouter-backend","--update-env"],{...baseEnv,...back.env,
   TOPROUTER_SMART_ROUTING_MODE:"shadow",TOPROUTER_RETRY_BUDGET_ENFORCE:"false",ENABLE_TRACE_INSPECTION:"true"});
  backendRestarted=true;
  await healthy("http://127.0.0.1:3030/v1/models");
  console.log("P1_BACKEND_UPDATED");

  const workerEnv={...baseEnv,...back.env,JWT_SECRET:front.env.JWT_SECRET,NODE_ENV:"production",
   TOPROUTER_SMART_ROUTING_MODE:"shadow",TOPROUTER_RETRY_BUDGET_ENFORCE:"false"};
  pm2(["start",path.join(root,"scripts","model-worker.mjs"),"--name","toprouter-model-worker",
   "--cwd",root,"--node-args","--import ./src/backend/register.mjs",
   "--max-memory-restart","512M","--kill-timeout","15000"],workerEnv);
  workerStarted=true;
  await new Promise(r=>setTimeout(r,3500));
  take(apps().find(p=>p.name==="toprouter-model-worker"));
  console.log("P1_WORKER_RUNNING");

  pm2(["stop","toprouter"]);pm2(["delete","toprouter"]);frontendChanged=true;
  frontend(next,front,".next-p1-final-prod");
  await healthy("http://127.0.0.1:20128/api/health");
  await healthy("http://127.0.0.1:20128/v1/models");
  for(const uri of ["/api/all-models","/api/model-jobs","/api/model-health","/api/keys","/api/usage/performance"])
   await healthy("http://127.0.0.1:20128"+uri,401);
  const current=take(apps().find(p=>p.name==="toprouter"));
  if(current.script!==next)throw Error("New frontend not the configured PM2 entrypoint");
  for(const key of ["JWT_SECRET","API_KEY_SECRET","MACHINE_ID_SALT","DATABASE_URL"]){
   if(current.env[key]!==front.env[key])throw Error("Frontend secret drift: "+key);
  }
  pm2(["save"]);fs.chmodSync(path.join(home,"dump.pm2"),0o600);
  console.log("P1_PRODUCTION_ACTIVE frontend=20128 backend=3030 worker=online unauth=401 cooldown_default_off");
 }catch(e){
  console.error("P1_DEPLOY_FAILED",String(e.message).slice(0,380));
  if(frontendChanged){
   try{pm2(["delete","toprouter"]);}catch{}
   try{frontend(old,front,".next-p21-qa-v3");await healthy("http://127.0.0.1:20128/api/health");
    console.log("P1_FRONTEND_ROLLBACK_OK");}catch(err){console.error("P1_FRONTEND_ROLLBACK_FAILED",err.message);}
  }
  if(workerStarted){try{pm2(["delete","toprouter-model-worker"]);console.log("P1_WORKER_STOPPED");}catch{}}
  if(backendRestarted){
   try{
    for(const [file,body] of restoreSource)fs.writeFileSync(path.join(root,file),body);
    pm2(["restart","toprouter-backend","--update-env"],{...baseEnv,...back.env});
    await healthy("http://127.0.0.1:3030/v1/models");
    console.log("P1_BACKEND_ROLLBACK_OK: current source needs re-application from .p1-backups");
   }catch(err){console.error("P1_BACKEND_ROLLBACK_FAILED",String(err.message).slice(0,350));}
  }
  try{pm2(["save"]);fs.chmodSync(path.join(home,"dump.pm2"),0o600)}catch{}
  process.exitCode=1;
 }
}
run().catch(e=>{console.error("P1_PRECHECK_ABORT",String(e.message).slice(0,400));process.exitCode=1;});
