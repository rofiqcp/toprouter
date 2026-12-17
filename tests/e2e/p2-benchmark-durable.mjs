import assert from "node:assert/strict";
import http from "node:http";
import {spawn} from "node:child_process";
import {once} from "node:events";
import {saveCatalog,modelDb} from "../../src/lib/models/modelControl.js";
import {createJob,getJob,jobAction} from "../../src/lib/models/modelJobs.js";
import {benchmarkDb,leaderboard,readRunSamples} from "../../src/lib/models/benchmarkRepo.js";

if(!process.env.DATABASE_URL || !new URL(process.env.DATABASE_URL).pathname.endsWith("_test") || !/search_path=tr_test_/.test(new URL(process.env.DATABASE_URL).searchParams.get("options")||"")) throw Error("Isolated PostgreSQL test schema required");
let active=0,maxParallel=0,calls=0;
const server=http.createServer(async(req,res)=>{
 if(req.method!=="POST"||req.url!=="/api/benchmark/probe"){res.statusCode=404;res.end("{}");return}
 active++;maxParallel=Math.max(maxParallel,active);calls++;
 let body="";for await(const chunk of req)body+=chunk;
 const input=JSON.parse(body);
 await new Promise(r=>setTimeout(r,80));active--;
 res.setHeader("content-type","application/json");
 res.end(JSON.stringify({ok:true,status:200,model:input.model,profile:input.profile,
  stream:true,ttftMs:110,e2eMs:1200,tpotMs:22,outputTps:45,inputTokens:22,
  outputTokens:50,estimatedCostUsd:0.000002,qualityPass:null,errorCategory:null}));
});
await new Promise((resolve,reject)=>server.once("error",reject).listen(0,"127.0.0.1",resolve));
const port=server.address().port;
const delay=ms=>new Promise(r=>setTimeout(r,ms));
const wait=async(fn,ms=25000)=>{const until=Date.now()+ms;while(Date.now()<until){const x=await fn();if(x)return x;await delay(150)}throw Error("Timed out waiting for benchmark worker")};
let child;
const start=()=>{
 child=spawn(process.execPath,["--no-warnings","--import","./src/backend/register.mjs","scripts/model-worker.mjs"],
 {cwd:process.cwd(),env:{...process.env,TOPROUTER_WORKER_BASE_URL:"http://127.0.0.1:"+port,JWT_SECRET:"synthetic-benchmark-key".repeat(3)},stdio:["ignore","pipe","pipe"]});
 child.stdout.resume();child.stderr.resume();
};
const stop=async()=>{
 if(!child||child.exitCode!==null)return;
 const previous=child;child=null;previous.kill("SIGTERM");
 await Promise.race([once(previous,"exit"),delay(4000)]);
 if(previous.exitCode===null)previous.kill("SIGKILL");
};
try{
 await benchmarkDb();
 await saveCatalog({provider:"fixture-bench",model:"alpha"});
 await saveCatalog({provider:"fixture-bench",model:"beta"});
 const {job}=await createJob("benchmark-all",{maxModels:2,repeats:5,maxRequests:10,allowPaid:true,
  maxEstimatedUsd:3,profile:"stability",concurrency:4});
 start();
 await wait(async()=>(await getJob(job.id)).completed>=1);
 await jobAction(job.id,"pause");
 await wait(async()=>(await getJob(job.id)).state==="paused");
 await stop();
 const paused=await getJob(job.id);
 assert.equal(paused.completed,1);assert.equal(paused.state,"paused");
 console.log("P2_PAUSED_AT_MODEL",paused.completed);
 start();await jobAction(job.id,"resume");
 const completed=await wait(async()=>{
  const j=await getJob(job.id);
  return ["completed","completed_with_errors","failed"].includes(j.state)?j:null;
 });
 assert.equal(completed.state,"completed");
 assert.equal(completed.completed,2);assert.equal(completed.failed,0);
 assert.equal(calls,10,"Only 2x5 real probe requests, no replay");
 assert.equal(maxParallel,4);
 const data=await leaderboard({profile:"stability",concurrency:4,maxOutputTokens:64,q:"fixture-bench"});
 assert.equal(data.total,2);assert.equal(data.rows[0].score,null,"5 samples are provisional, not ranked");
 for(const x of ["fixture-bench/alpha","fixture-bench/beta"]){
  const runId=job.id+":"+x+":stability";
  assert.equal((await readRunSamples(runId)).length,5);
 }
 console.log("P2_WORKER_BENCHMARK_DURABLE_PASS",completed.completed,"models",calls,"samples","maxParallel",maxParallel);
}finally{await stop();server.close()}
