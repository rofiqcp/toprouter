#!/usr/bin/env node
// One-time P0/P1 safety cutover. --check validates only; --deploy applies.
const {execFileSync}=require("node:child_process");
const fs=require("node:fs"),path=require("node:path");
const root=path.resolve(__dirname,".."),home="/home/sirobo/.pm2";
const old=path.join(root,".next-p1-persistence-prod/standalone/custom-server.js");
const next=path.join(root,".next-p0-safe-prod/standalone/custom-server.js");
const env={...process.env,PM2_HOME:home};
function pm(args,e=env){return execFileSync("pm2",args,{cwd:root,env:e,encoding:"utf8",maxBuffer:25e6,timeout:70000});}
function list(){return JSON.parse(pm(["jlist"]));}
function snapshot(p){
 if(!p||p.pm2_env.status!=="online")throw Error("PM2 process missing or offline");
 const vars={};
 for(const [k,v] of Object.entries(p.pm2_env))
  if(/^[A-Z][A-Z0-9_]*$/.test(k)&&(typeof v==="string"||typeof v==="number"))vars[k]=String(v);
 return {script:p.pm2_env.pm_exec_path,env:vars};
}
async function check(url,status=200){
 for(let i=0;i<30;i++){
  try{const r=await fetch(url,{signal:AbortSignal.timeout(2500),cache:"no-store"});if(r.status===status)return;}catch{}
  await new Promise(r=>setTimeout(r,350));
 }
 throw Error("Unexpected HTTP response "+url+" expected "+status);
}
function startFrontend(script,previous,dist){
 pm(["start",script,"--name","toprouter","--cwd",root,"--max-memory-restart","1G","--kill-timeout","15000"],
  {...env,...previous.env,PORT:"20128",HOSTNAME:"0.0.0.0",NEXT_DIST_DIR:dist,ENABLE_TRACE_INSPECTION:"true"});
}
(async()=>{
 const running=list();
 const front=snapshot(running.find(p=>p.name==="toprouter"));
 const back=snapshot(running.find(p=>p.name==="toprouter-backend"));
 const worker=snapshot(running.find(p=>p.name==="toprouter-model-worker"));
 // Idempotent read-only verification after P0 was already deployed.
 // Never stop an active service merely because --check is run again.
 if(front.script===next){
  if(worker.script!==path.join(root,"scripts/model-worker.mjs"))throw Error("Unexpected active worker entrypoint");
  if(!front.env.JWT_SECRET||!back.env.DATABASE_URL)throw Error("Missing production auth or database config");
  if(!fs.existsSync(next)||!fs.existsSync(old))throw Error("Active build or rollback artifact missing");
  if(front.env.ENABLE_TRACE_INSPECTION!=="true"||back.env.ENABLE_TRACE_INSPECTION!=="true")
   throw Error("Trace inspection disabled on frontend or API backend");
  if(back.env.TOPROUTER_SMART_ROUTING_MODE!=="shadow"||
     back.env.TOPROUTER_RETRY_BUDGET_ENFORCE!=="false"||
     back.env.TOPROUTER_BENCHMARK_CANARY_PERCENT!=="0")
   throw Error("Production safe-routing config drift");
  await check("http://127.0.0.1:20128/api/health");
  await check("http://127.0.0.1:3030/v1/models");
  await check("http://127.0.0.1:20128/api/usage/request-details",401);
  await check("http://127.0.0.1:20128/api/usage/request-details/p0-auth-check",401);
  console.log("P0_SAFE_ACTIVE_CHECK_PASS front=20128 back=3030 worker=online trace=enabled shadow=true canary=0");
  return console.log("P0_SAFE_ALREADY_DEPLOYED_NO_CHANGES");
 }
 if(front.script!==old)throw Error("Active frontend not expected P1 build: refusing cutover");
 if(!fs.existsSync(old)||!fs.existsSync(next))throw Error("Missing active or rollback artifacts");
 if(worker.script!==path.join(root,"scripts/model-worker.mjs"))throw Error("Unknown worker entrypoint");
 if(!front.env.JWT_SECRET||!back.env.DATABASE_URL)throw Error("Missing existing secret or database config");
 if(back.env.TOPROUTER_SMART_ROUTING_MODE!=="shadow"||
 back.env.TOPROUTER_RETRY_BUDGET_ENFORCE!=="false")throw Error("Production shadow setting changed");
 const builds=JSON.parse(fs.readFileSync(path.join(root,".next-p0-safe-prod/routes-manifest.json"),"utf8")).rewrites;
 const routes=Array.isArray(builds)?builds:Object.values(builds||{}).filter(Array.isArray).flat();
 if(!routes.some(r=>r.source==="/v1/:path*"&&String(r.destination).startsWith("http://127.0.0.1:3030/")))
  throw Error("Missing API reverse proxy");
 const backups=fs.readdirSync(path.join(root,".p2-backups")).filter(p=>p.endsWith(".dump"));
 if(!backups.length)throw Error("Missing P1 database backup");
 // Dedicated read-only guard: no in-flight paid model-job during cutover.
 const {Client}=require("pg"),client=new Client({connectionString:back.env.DATABASE_URL,connectionTimeoutMillis:5000});
 await client.connect();
 let jobs;
 try{jobs=(await client.query("SELECT COUNT(*)::int AS n FROM modeljobs WHERE state IN ('queued','running','paused','cancelling','pausing')")).rows[0].n;}
 finally{await client.end()}
 if(jobs!==0)throw Error("Background model job running or waiting: defer worker restart");
 await check("http://127.0.0.1:20128/api/health");
 await check("http://127.0.0.1:3030/v1/models");
 console.log("P0_SAFE_PRECHECK_PASS worker_no_jobs=true shadow=true same_db=true rollback=true");
 if(!process.argv.includes("--deploy"))return console.log("P0_SAFE_DRY_RUN_NO_CHANGES");
 pm(["save"]);
 fs.chmodSync(path.join(home,"dump.pm2"),0o600);
 const backup=path.join(root,".p2-backups","pm2-before-p0-safe-"+new Date().toISOString().replace(/[:.]/g,"-")+".json");
 fs.copyFileSync(path.join(home,"dump.pm2"),backup);fs.chmodSync(backup,0o600);
 let frontendChanged=false,workerRestarted=false,backRestarted=false;
 try{
  pm(["stop","toprouter"]);pm(["delete","toprouter"]);frontendChanged=true;
  startFrontend(next,front,".next-p0-safe-prod");
  await check("http://127.0.0.1:20128/api/health");
  for(const api of ["/api/all-models","/api/model-jobs","/api/model-health","/api/usage/performance","/api/keys",
    "/api/benchmark/leaderboard","/api/benchmark/runs","/api/benchmark/conformance","/api/benchmark/canary",
    "/api/benchmark/maintenance","/api/benchmark/health"])
   await check("http://127.0.0.1:20128"+api,401);
  const anon=await fetch("http://127.0.0.1:20128/api/benchmark/probe",{
   method:"POST",headers:{"Content-Type":"application/json"},body:"{}",signal:AbortSignal.timeout(5000)});
  if(anon.status!==401)throw Error("Anonymous benchmark probe must be 401");
  const noPreflight=await fetch("http://127.0.0.1:20128/api/benchmark/preflight",{
   method:"POST",headers:{"Content-Type":"application/json"},body:"{}",signal:AbortSignal.timeout(5000)});
  if(noPreflight.status!==401)throw Error("Anonymous benchmark preflight must be 401");
  console.log("P0_SAFE_FRONTEND_ACTIVE");
  pm(["restart","toprouter-model-worker","--update-env"],{...env,...worker.env});
  workerRestarted=true;await new Promise(r=>setTimeout(r,2400));
  snapshot(list().find(p=>p.name==="toprouter-model-worker"));
  pm(["restart","toprouter-backend","--update-env"],{...env,...back.env,
   TOPROUTER_BENCHMARK_SHADOW:"true",TOPROUTER_BENCHMARK_ROUTING_MODE:"shadow",
   TOPROUTER_BENCHMARK_CANARY_PERCENT:"0"});
  backRestarted=true;
  await check("http://127.0.0.1:3030/v1/models");
  await check("http://127.0.0.1:20128/v1/models");
  const f=snapshot(list().find(p=>p.name==="toprouter"));
  if(f.script!==next)throw Error("Unexpected new frontend launch path");
  for(const key of ["JWT_SECRET","API_KEY_SECRET","MACHINE_ID_SALT","DATABASE_URL"]){
   if(f.env[key]!==front.env[key])throw Error("Frontend environment drift: "+key);
  }
  pm(["save"]);fs.chmodSync(path.join(home,"dump.pm2"),0o600);
  console.log("P0_SAFE_PRODUCTION_ACTIVE front=20128 back=3030 worker=online benchmark=shadow canary=0");
 }catch(e){
  console.error("P0_SAFE_DEPLOY_FAILURE",String(e.message).slice(0,200));
  if(frontendChanged){
   try{pm(["delete","toprouter"])}catch{}
   try{startFrontend(old,front,".next-p1-persistence-prod");await check("http://127.0.0.1:20128/api/health");
    console.log("P0_SAFE_FRONTEND_ROLLBACK_OK");}catch(err){console.error("P0_SAFE_FRONTEND_ROLLBACK_FAILED",err.message)}
  }
  if(workerRestarted)try{pm(["restart","toprouter-model-worker","--update-env"],{...env,...worker.env})}catch{}
  if(backRestarted)try{pm(["restart","toprouter-backend","--update-env"],{...env,...back.env})}catch{}
  try{pm(["save"]);fs.chmodSync(path.join(home,"dump.pm2"),0o600)}catch{}
  process.exitCode=1;
 }
})().catch(e=>{console.error("P0_SAFE_ABORT",String(e.message).slice(0,300));process.exitCode=1});
