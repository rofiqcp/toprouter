#!/usr/bin/env node
// Emergency operator command, run on sirobo: node scripts/benchmark-canary-emergency-stop.cjs --stop
// Never touches provider credentials, existing keys, frontend or database.
const {execFileSync}=require("node:child_process");
const env={...process.env,PM2_HOME:"/home/sirobo/.pm2"};
const pm=(args,e=env)=>execFileSync("pm2",args,{env:e,encoding:"utf8",maxBuffer:30000000,timeout:30000});
const apps=JSON.parse(pm(["jlist"])),backend=apps.find(x=>x.name==="toprouter-backend");
if(!backend||backend.pm2_env.status!=="online")throw Error("Backend not online");
const copied={};
for(const [k,v] of Object.entries(backend.pm2_env))
 if(/^[A-Z][A-Z0-9_]*$/.test(k)&&(typeof v==="string"||typeof v==="number"))copied[k]=String(v);
if(!copied.JWT_SECRET||!copied.DATABASE_URL)throw Error("Missing live JWT or database config; refusing dangerous restart");
console.log("CURRENT_MODE",copied.TOPROUTER_SMART_ROUTING_MODE,"BENCHMARK",copied.TOPROUTER_BENCHMARK_ROUTING_MODE,
 "CANARY",copied.TOPROUTER_BENCHMARK_CANARY_PERCENT);
if(!process.argv.includes("--stop")){console.log("DRY_RUN: no changes. Use --stop to force shadow and 0% canary.");process.exit(0);}
const updated={...env,...copied,TOPROUTER_SMART_ROUTING_MODE:"shadow",
 TOPROUTER_BENCHMARK_ROUTING_MODE:"shadow",TOPROUTER_BENCHMARK_CANARY_PERCENT:"0",
 TOPROUTER_BENCHMARK_SHADOW:"true"};
pm(["restart","toprouter-backend","--update-env"],updated);
const now=JSON.parse(pm(["jlist"])).find(x=>x.name==="toprouter-backend");
if(now.pm2_env.status!=="online"||now.pm2_env.TOPROUTER_SMART_ROUTING_MODE!=="shadow"||
 now.pm2_env.TOPROUTER_BENCHMARK_CANARY_PERCENT!=="0")throw Error("Emergency stop did not verify; operator intervention required");
pm(["save"]);
console.log("BENCHMARK_CANARY_EMERGENCY_STOP_VERIFIED","smart=shadow","canary=0");
