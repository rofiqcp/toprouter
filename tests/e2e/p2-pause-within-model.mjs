import assert from "node:assert/strict";
import http from "node:http";
import {spawn} from "node:child_process";
import {once} from "node:events";
import {saveCatalog} from "../../src/lib/models/modelControl.js";
import {createJob,jobAction,getJob} from "../../src/lib/models/modelJobs.js";
import {readRunSamples,benchmarkDb} from "../../src/lib/models/benchmarkRepo.js";
if(!process.env.DATABASE_URL || !new URL(process.env.DATABASE_URL).pathname.endsWith("_test") || !/search_path=tr_test_/.test(new URL(process.env.DATABASE_URL).searchParams.get("options")||"")) throw Error("Isolated PostgreSQL test schema required");
let active=0,maxActive=0,calls=0;
const server=http.createServer(async(req,res)=>{
 if(req.url!=="/api/benchmark/probe"||req.method!=="POST"){res.writeHead(404).end("{}");return}
 calls++;active++;maxActive=Math.max(maxActive,active);
 await new Promise(resolve=>setTimeout(resolve,280));
 active--;res.setHeader("Content-Type","application/json");
 res.end(JSON.stringify({ok:true,status:200,ttftMs:null,e2eMs:850,outputTokens:6,
  inputTokens:15,estimatedCostUsd:0.000001,protocol:"chat",stream:false,qualityPass:null}));
});
await new Promise((resolve,reject)=>server.once("error",reject).listen(0,"127.0.0.1",resolve));
const port=server.address().port,sleep=ms=>new Promise(r=>setTimeout(r,ms));
const wait=async(fn,timeout=22000)=>{const until=Date.now()+timeout;while(Date.now()<until){const x=await fn();if(x)return x;await sleep(45)}throw Error("Timeout fixture");};
let worker;
const start=()=>{
 worker=spawn(process.execPath,["--no-warnings","--import","./src/backend/register.mjs","scripts/model-worker.mjs"],
 {cwd:process.cwd(),env:{...process.env,TOPROUTER_WORKER_BASE_URL:"http://127.0.0.1:"+port,
 JWT_SECRET:"fixture-key".repeat(9)},stdio:["ignore","pipe","pipe"]});
 worker.stdout.resume();worker.stderr.resume();
};
const stop=async()=>{if(worker?.exitCode===null){
 const pid=worker;worker=null;pid.kill("SIGTERM");
 await Promise.race([once(pid,"exit"),sleep(4000)]);if(pid.exitCode===null)pid.kill("SIGKILL");
}};
try{
 await benchmarkDb();
 const model=await saveCatalog({provider:"fixture-pause",model:"single"});
 const {job}=await createJob("benchmark-all",{allowPaid:true,maxModels:1,
  modelIds:[model],profile:"stability",concurrency:4,repeats:20,maxRequests:20,maxEstimatedUsd:3});
 start();
 await wait(()=>calls>=4);
 await jobAction(job.id,"pause");
 const stopped=await wait(async()=>{const state=await getJob(job.id);return state.state==="paused"?state:null});
 const runId=job.id+":"+model+":stability",partial=await readRunSamples(runId);
 assert.ok(partial.length>=4&&partial.length<20,"Pause must stop before full 20 paid calls");
 assert.equal(stopped.state,"paused");
 await stop();
 start();await jobAction(job.id,"resume");
 const finish=await wait(async()=>{const j=await getJob(job.id);return j.state==="completed"?j:null},30000);
 assert.equal(finish.completed,1);assert.equal(finish.failed,0);
 const samples=await readRunSamples(runId);
 assert.equal(samples.length,20);assert.equal(calls,20,"Never repeat already-billed probes on resume");
 assert.equal(maxActive,4);
 console.log("P2_MID_MODEL_PAUSE_AND_RESUME_PASS","partial",partial.length,"total",calls,"peak",maxActive);
}finally{await stop();server.close();}
