import assert from "node:assert/strict";
import http from "node:http";
import {spawn} from "node:child_process";
import {once} from "node:events";
import {modelDb,modelCatalog} from "../../src/lib/models/modelControl.js";
import {createJob,getJob,jobAction} from "../../src/lib/models/modelJobs.js";
import {createProviderConnection} from "../../src/lib/db/repos/connectionsRepo.js";

if(!process.env.DATABASE_URL || !new URL(process.env.DATABASE_URL).pathname.endsWith("_test") || !/search_path=tr_test_/.test(new URL(process.env.DATABASE_URL).searchParams.get("options")||"")) throw Error("Isolated PostgreSQL test schema required");
const log=[];
let active=0,maxActive=0;
const server=http.createServer(async(req,res)=>{
 if(req.url?.endsWith("/models")&&req.method==="GET"){
  res.setHeader("Content-Type","application/json");
  res.end(JSON.stringify({models:[
   {id:"fixture-alpha",name:"Alpha"},
   {id:"fixture-beta",name:"Beta"},
   {id:"fixture-gamma",name:"Gamma"}]}));
  return;
 }
 if(req.url==="/api/models/test"&&req.method==="POST"){
  active++;maxActive=Math.max(maxActive,active);
  let data="";for await(const part of req)data+=part;
  log.push(JSON.parse(data).model);
  await new Promise(r=>setTimeout(r,500));active--;
  res.setHeader("Content-Type","application/json");
  res.end(JSON.stringify({ok:true,latencyMs:501,status:200}));
  return;
 }
 res.statusCode=404;res.end("{}");
});
await new Promise((ok,fail)=>server.once("error",fail).listen(0,"127.0.0.1",ok));
const port=server.address().port;
const wait=async(fn,maxMs=22000)=>{
 const until=Date.now()+maxMs;
 while(Date.now()<until){
  const x=await fn();if(x)return x;
  await new Promise(r=>setTimeout(r,120));
 }
 throw Error("Timeout waiting for fixture job");
};
let child=null,stderr="";
function launch(){
 const env={...process.env,TOPROUTER_WORKER_BASE_URL:"http://127.0.0.1:"+port,
  JWT_SECRET:"synthetic-test-session-key".repeat(2)};
 child=spawn(process.execPath,["--no-warnings","--import","./src/backend/register.mjs","scripts/model-worker.mjs"],
  {cwd:process.cwd(),env,stdio:["ignore","pipe","pipe"]});
 child.stderr.on("data",b=>stderr+=b.toString().slice(0,250));
 child.stdout.resume();
}
async function stop(){
 if(!child)return;
 const previous=child;child=null;
 if(previous.exitCode!==null)return;
 previous.kill("SIGTERM");
 await Promise.race([once(previous,"exit"),new Promise(r=>setTimeout(r,3000))]);
 if(previous.exitCode===null)previous.kill("SIGKILL");
}
try{
 await modelDb();
 const c=await createProviderConnection({
  provider:"fixture",name:"Synthetic only",authType:"apiKey",isActive:true,
  apiKey:"fixture-not-real",providerSpecificData:{}
 });
 assert.ok(c,"Fixture connection");
 const first=await createJob("import-all",{maxModels:20});
 assert.equal(first.job.state,"queued");
 launch();
 const imported=await wait(async()=>{
  const state=await getJob(first.job.id);
  return ["completed","completed_with_errors","failed"].includes(state.state)?state:null;
 });
 assert.equal(imported.state,"completed",JSON.stringify(imported));
 assert.equal((await modelCatalog({provider:"fixture"})).total,3);
 console.log("FIXTURE_IMPORT_ALL_PASS",imported.completed,"items",3,"models");
 const second=await createJob("test-all",{maxModels:20,maxRequests:20,maxEstimatedUsd:1,maxOutputTokens:256,allowUnknownPrice:true,allowPaid:true});
 await wait(async()=>(await getJob(second.job.id)).completed>=1);
 await jobAction(second.job.id,"pause");
 await wait(async()=>(await getJob(second.job.id)).state==="paused");
 await stop();
 const mid=await getJob(second.job.id);
 assert.equal(mid.state,"paused");
 assert.ok(mid.completed>=1 && mid.completed<3);
 console.log("FIXTURE_PAUSE_AND_RESTART_PASS",mid.completed);
 launch();
 await jobAction(second.job.id,"resume");
 const tested=await wait(async()=>{
  const state=await getJob(second.job.id);
  return ["completed","completed_with_errors","failed"].includes(state.state)?state:null;
 });
 assert.equal(tested.state,"completed",JSON.stringify(tested));
 assert.equal(tested.completed,3);
 assert.equal(maxActive,1,"Requests must be strictly sequential");
 assert.equal(log.length,3,"Exactly one test per item; no replay");
 console.log("FIXTURE_TEST_ALL_RESTART_PASS",tested.completed,"tested",log.length,"maxParallel",maxActive);
 console.log("P1_WORKER_E2E_PASS");
}finally{await stop();server.close()}
