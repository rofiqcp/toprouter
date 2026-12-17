import { firstRow } from "../../src/lib/db/queryResults.js";
import assert from "node:assert/strict";
import http from "node:http";
import {spawn} from "node:child_process";
import {once} from "node:events";
import {createProviderConnection} from "../../src/lib/db/repos/connectionsRepo.js";
import {modelDb,modelCatalog,saveCatalogTest} from "../../src/lib/models/modelControl.js";
import {createJob,getJob} from "../../src/lib/models/modelJobs.js";

if(!process.env.DATABASE_URL || !new URL(process.env.DATABASE_URL).pathname.endsWith("_test") || !/search_path=tr_test_/.test(new URL(process.env.DATABASE_URL).searchParams.get("options")||"")) throw Error("Isolated PostgreSQL test schema required");
const nap=ms=>new Promise(r=>setTimeout(r,ms));
const until=async(fn,limit=45000)=>{const deadline=Date.now()+limit;while(Date.now()<deadline){const v=await fn();if(v)return v;await nap(40)}throw Error("Timed out waiting for worker");};
const models=Array.from({length:12},(_,i)=>"m"+String(i).padStart(3,"0"));
const fetched=[],tested=new Map();let connectionIds=[],slowSecondImport=false,secondImportSeen=false,serverCalls=0,worker;
const server=http.createServer(async(req,res)=>{
 serverCalls++;
 if(!req.headers.cookie?.includes("auth_token=")){res.writeHead(401).end("{}");return}
 res.setHeader("Content-Type","application/json");
 if(req.method==="GET"&&req.url.startsWith("/api/providers/")){
  const connectionId=decodeURIComponent(req.url.split("/")[3]);
  fetched.push(connectionId);
  if(!connectionIds.includes(connectionId)){res.writeHead(404).end("{}");return}
  if(connectionId===connectionIds[1]){secondImportSeen=true;await nap(slowSecondImport?1000:90);}
  else await nap(90);
  const subset=connectionId===connectionIds[0]?models.slice(0,8):models.slice(4);
  res.end(JSON.stringify({models:subset.map(id=>({id,kind:"llm",name:id}))}));
  return;
 }
 if(req.method==="POST"&&req.url==="/api/models/test"){
  let raw="";for await(const part of req)raw+=part;
  const body=JSON.parse(raw),id=body.model;
  tested.set(id,(tested.get(id)||0)+1);
  await nap(55);
  if(id.endsWith("/m011")){res.writeHead(503).end('{"error":"synthetic-provider-503"}');return}
  const passed=!id.endsWith("/m008")&&!id.endsWith("/m009");
  res.end(JSON.stringify({ok:passed,latencyMs:55,status:passed?200:429,
   error:passed?null:"synthetic provider rate limited"}));
  return;
 }
 res.writeHead(404).end("{}");
});
await new Promise((resolve,reject)=>server.once("error",reject).listen(0,"127.0.0.1",resolve));
const port=server.address().port,db=await modelDb();
const start=()=>{
 worker=spawn(process.execPath,["--no-warnings","--import","./src/backend/register.mjs","scripts/model-worker.mjs"],
 {cwd:process.cwd(),env:{...process.env,TOPROUTER_WORKER_BASE_URL:"http://127.0.0.1:"+port,
 JWT_SECRET:"fixture-import-test-persist-key".repeat(3)},stdio:["ignore","pipe","pipe"]});
 worker.stdout.resume();worker.stderr.resume();
};
const stop=async()=>{
 if(!worker)return;
 const p=worker;worker=null;
 if(p.exitCode===null){p.kill("SIGTERM");await Promise.race([once(p,"exit"),nap(3000)]);}
 if(p.exitCode===null)p.kill("SIGKILL");
};
const completion=id=>until(async()=>{const job=await getJob(id);return ["completed","completed_with_errors","failed"].includes(job?.state)?job:null;});
async function reopenWithNewProcess(){
 const command=[
  'import {modelCatalog} from "./src/lib/models/modelControl.js";',
  'import {listJobs} from "./src/lib/models/modelJobs.js";',
  'const data=await modelCatalog({q:"fixture-persist/",limit:100});',
  'const jobs=await listJobs();',
  'console.log("FRESH_PROCESS_DB",JSON.stringify({count:data.total,all:data.models.map(r=>({id:r.id,enabled:r.enabled,ok:r.testok,lasttest:r.lasttest,error:r.error})),jobs:jobs.map(x=>({type:x.type,state:x.state,completed:x.completed,passed:x.passed,failed:x.failed}))}));'
 ].join("\n");
 const p=spawn(process.execPath,["--no-warnings","--import","./src/backend/register.mjs","--input-type=module","-e",command],
  {cwd:process.cwd(),env:process.env,stdio:["ignore","pipe","pipe"]});
 let out="",err="";p.stdout.on("data",x=>out+=x);p.stderr.on("data",x=>err+=x);
 const [exit]=await once(p,"exit");assert.equal(exit,0,err.slice(0,500));
 const line=out.split("\n").find(x=>x.startsWith("FRESH_PROCESS_DB "));
 assert.ok(line,"Fresh process did not read PostgreSQL");
 return JSON.parse(line.slice("FRESH_PROCESS_DB ".length));
}
try{
 const c1=await createProviderConnection({provider:"fixture-persist",authType:"apikey",name:"fixture account A",apiKey:"fixture-only"});
 const c2=await createProviderConnection({provider:"fixture-persist",authType:"apikey",name:"fixture account B",apiKey:"fixture-only"});
 connectionIds=[c1.id,c2.id];
 assert.equal(connectionIds.length,2);
 const {job:import1}=await createJob("import-all",{maxModels:1});
 assert.equal(import1.options.maxModels,10000,"Import All must not truncate provider accounts using Test All limit");
 slowSecondImport=true;start();
 await until(()=>secondImportSeen);
 // Simulate an actual abrupt crash, rather than allowing a graceful shutdown
 // to finish the metadata request before the interrupted-state assertion.
 const crashed=worker;worker=null;
 const exited=once(crashed,"exit");
 crashed.kill("SIGKILL");
 await exited;
 const running=await db.query("SELECT COUNT(*) AS n FROM modeljobitems WHERE jobid=$1 AND state='running'",[import1.id]).then(firstRow);
 assert.ok(Number(running.n)>=1,"Kill worker while second metadata request in flight");
 await db.query("UPDATE modeljobs SET leaseuntil='1' WHERE id=$1",[import1.id]);
 slowSecondImport=false;start();
 const finishedImport=await completion(import1.id);
 assert.equal(finishedImport.state,"completed");
 assert.equal(finishedImport.total,2);assert.equal(finishedImport.passed,2);
 assert.equal(finishedImport.reportedModels,16,"Report includes all account listings, even overlaps");
 const perAccount=await getJob(import1.id,true);
 assert.equal(perAccount.items.length,2);
 assert.ok(perAccount.items.every(x=>x.importedcount===8));
 let catalog=await modelCatalog({q:"fixture-persist/",limit:100});
 assert.equal(catalog.total,12,"Overlapping providers must deduplicate catalog entries");
 console.log("IMPORT_ALL_FIRST_PASS",catalog.total,finishedImport.total,"restart=1");

 const preserved="fixture-persist/m003";
 await saveCatalogTest(preserved,{ok:true,latencyMs:77});
 await db.query("UPDATE modelcatalog SET enabled=0 WHERE id=$1",["fixture-persist/m002"]);
 const {job:import2}=await createJob("import-all",{maxModels:1});
 const importAgain=await completion(import2.id);
 assert.equal(importAgain.state,"completed");
 catalog=await modelCatalog({q:"fixture-persist/",limit:100});
 assert.equal(catalog.total,12);
 const index=new Map(catalog.models.map(x=>[x.id,x]));
 assert.equal(Number(index.get("fixture-persist/m002").enabled),0);
 assert.equal(Number(index.get(preserved).testok),1);
 assert.equal(Number(index.get(preserved).latencyms),77);
 console.log("REIMPORT_UPSERT_PRESERVED_ENABLED_AND_TEST_STATUS");

 const {job:tests}=await createJob("test-all",{maxModels:100,maxRequests:100,maxEstimatedUsd:1,maxOutputTokens:256,allowUnknownPrice:true,allowPaid:true});
 const testedJob=await completion(tests.id);
 assert.equal(testedJob.state,"completed_with_errors");
 assert.equal(testedJob.total,11,"Disabled model must not be tested");
 assert.equal(testedJob.completed,11);
 assert.equal(testedJob.failed,3,"Two model errors plus one HTTP 503");
 assert.equal(tested.size,11);
 assert.ok([...tested.values()].every(n=>n===1),"No duplicate paid probes");
 catalog=await modelCatalog({q:"fixture-persist/",limit:100});
 const looked=new Map(catalog.models.map(x=>[x.id,x]));
 for(const model of catalog.models.filter(x=>Number(x.enabled)===1)){
  assert.ok(model.lasttest,model.id+" should be marked tested even after HTTP 503");
  assert.ok([0,1].includes(Number(model.testok)),model.id+" result must persist");
 }
 assert.equal(Number(looked.get("fixture-persist/m011").testok),0);
 assert.match(String(looked.get("fixture-persist/m011").error),/503/);
 assert.equal(looked.get("fixture-persist/m002").lasttest,null,"Disabled model was not tested");
 await stop();
 const fresh=await reopenWithNewProcess();
 assert.equal(fresh.count,12);
 const byId=new Map(fresh.all.map(x=>[x.id,x]));
 assert.ok(byId.get("fixture-persist/m011").lasttest);
 assert.equal(Number(byId.get("fixture-persist/m011").ok),0);
 assert.equal(Number(byId.get("fixture-persist/m002").enabled),0);
 assert.equal(fresh.jobs.find(x=>x.type==="test-all").completed,11);
 // A new Test All without price consent must never send a paid request.
 const beforeTested=[...tested.values()].reduce((a,b)=>a+b,0);
 const lastTestSnapshot=new Map(catalog.models.map(x=>[x.id,x.lasttest]));
 const {job:safeJob}=await createJob("test-all",{maxModels:100,maxRequests:100,maxEstimatedUsd:1,maxOutputTokens:64,
   allowUnknownPrice:false,allowPaid:true});
 start();
 const skipped=await completion(safeJob.id);
 assert.equal(skipped.skipped,11,"Unpriced models should be SKIPPED, not called");
 assert.equal(skipped.passed,0);assert.equal(skipped.failed,0);
 assert.equal([...tested.values()].reduce((a,b)=>a+b,0),beforeTested);
 const afterSkip=await modelCatalog({q:"fixture-persist/",limit:100});
 for(const row of afterSkip.models)assert.equal(row.lasttest,lastTestSnapshot.get(row.id));
 await stop();
 console.log("UNPRICED_FAIL_CLOSED_SKIPPED_NO_NETWORK_DISPATCH",skipped.skipped);
 console.log("TEST_ALL_PERSISTENT_FRESH_REOPEN_PASS",JSON.stringify({
  models:fresh.count,accounts:connectionIds.length,tests:testedJob.completed,passed:testedJob.passed,
  failed:testedJob.failed,http503Model:byId.get("fixture-persist/m011").ok,
  reimported:true,persistedJobs:fresh.jobs.length,networkCalls:serverCalls}));
}finally{await stop();server.close()}
