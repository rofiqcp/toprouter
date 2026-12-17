const assert=require("node:assert/strict");
const fs=require("node:fs"),path=require("node:path"),os=require("node:os");
const {spawn}=require("node:child_process");
const {once}=require("node:events");
const {chromium}=require("playwright");
const root=path.resolve(__dirname,"../.."),temp=fs.mkdtempSync("/tmp/p1-ui-persist-");
const dir=path.join(root,".qa-p0-safe","isolated-browser");
fs.mkdirSync(dir,{recursive:true,mode:0o700});fs.chmodSync(dir,0o700);
const env={...process.env,POSTGRES_ENABLED:"false",DATABASE_URL:"",DATA_DIR:temp,
 JWT_SECRET:["isolated","ui","jwt","synthetic","only"].join("-").repeat(3),NEXT_DIST_DIR:".next-p0-safe-prod",
 PORT:"20139",HOSTNAME:"127.0.0.1",NEXT_TELEMETRY_DISABLED:"1"};
const nap=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function waitForHttp(url,limit=28000){
 const start=Date.now();while(Date.now()-start<limit){
  try{const r=await fetch(url,{signal:AbortSignal.timeout(2000)});if(r.status===200)return}catch{}
  await nap(300);
 }
 throw Error("Isolated TopRouter HTTP unavailable");
}
async function runNode(code){
 const p=spawn(process.execPath,["--no-warnings","--import","./src/backend/register.mjs","--input-type=module","-e",code],
  {cwd:root,env,stdio:["ignore","pipe","pipe"]});
 let stdout="",stderr="";p.stdout.on("data",chunk=>stdout+=chunk);
 p.stderr.on("data",chunk=>stderr+=chunk);
 const [exit]=await once(p,"exit");assert.equal(exit,0,stderr.slice(0,700)+"\n"+stdout.slice(0,700));
 return stdout;
}
let app,browser;
(async()=>{
try{
 const seed=await runNode([
  'import {saveCatalog,saveCatalogTest,modelDb} from "./src/lib/models/modelControl.js";',
  'import {createJob,acquireJob,saveJobItem,saveImportResult,finishJobItem,updateJob} from "./src/lib/models/modelJobs.js";',
  'const models=["m000","m001","m002"];for(const m of models)await saveCatalog({provider:"fixture-ui",model:m});',
  'await saveCatalogTest("fixture-ui/m000",{ok:true,latencyMs:88,status:200});',
  'await saveCatalogTest("fixture-ui/m001",{ok:false,latencyMs:231,status:503,error:"fixture HTTP 503"});',
  'await (await modelDb()).query("UPDATE modelcatalog SET enabled=0 WHERE id=$1",["fixture-ui/m002"]);',
  'const a=await createJob("import-all",{maxModels:1});await acquireJob("seed-import");',
  'await saveJobItem(a.job.id,{id:"fixture-account",provider:"fixture-ui",connectionid:"fixture-account"});',
  'await saveImportResult(a.job.id+":fixture-account",a.job.id,3,"live");',
  'await finishJobItem(a.job.id+":fixture-account",{ok:true});',
  'await updateJob(a.job.id,"seed-import",{total:1,completed:1,passed:1,failed:0,state:"completed"});',
  'const b=await createJob("test-all",{allowPaid:true,maxModels:3,maxRequests:3,maxEstimatedUsd:1,maxOutputTokens:256,allowUnknownPrice:true});await acquireJob("seed-test");',
  'for(const m of models.slice(0,2)){await saveJobItem(b.job.id,{id:"fixture-ui/"+m,provider:"fixture-ui",modelid:"fixture-ui/"+m});',
  'await finishJobItem(b.job.id+":fixture-ui/"+m,{ok:m==="m000",status:m==="m000"?200:503,error:m==="m001"?"fixture HTTP 503":null});}',
  'await updateJob(b.job.id,"seed-test",{total:2,completed:2,passed:1,failed:1,state:"completed_with_errors"});',
  'console.log("ISOLATED_UI_SEED_PASS",a.job.id,b.job.id);'
 ].join("\n"));
 assert.ok(seed.includes("ISOLATED_UI_SEED_PASS"),"Seeding never completed");
 app=spawn(process.execPath,[".next-p0-safe-prod/standalone/custom-server.js"],
 {cwd:root,env,stdio:["ignore","pipe","pipe"]});
 let appErrors="";app.stderr.on("data",x=>appErrors+=x);
 app.stdout.resume();
 const BASE="http://127.0.0.1:20139";
 await waitForHttp(BASE+"/api/health");
 const {SignJWT}=await import("jose");
 const token=await new SignJWT({authenticated:true}).setProtectedHeader({alg:"HS256"})
  .setIssuedAt().setExpirationTime("20m").sign(new TextEncoder().encode(env.JWT_SECRET));
 browser=await chromium.launch({headless:true,executablePath:"/usr/bin/google-chrome",
 args:["--no-sandbox","--disable-dev-shm-usage"]});
 const issues=[];
 for(let cycle=1;cycle<=2;cycle++){
  const context=await browser.newContext({viewport:{width:1380,height:900}});
  await context.addCookies([{name:"auth_token",value:token,httpOnly:true,sameSite:"Lax",url:BASE}]);
  const page=await context.newPage();
  page.on("pageerror",e=>issues.push(String(e.message).slice(0,150)));
  const response=await page.goto(BASE+"/dashboard/all-models",{waitUntil:"domcontentloaded",timeout:25000});
  assert.equal(response.status(),200);
  await page.getByRole("heading",{name:/All Models/}).waitFor({timeout:15000});
  await page.waitForFunction(()=>document.querySelectorAll("tbody tr").length===3,{timeout:12000});
  const texts={};
  for(const m of ["m000","m001","m002"]){
   const row=page.locator("tbody tr").filter({hasText:m}).first();
   texts[m]=await row.innerText();
  }
  assert.match(texts.m000,/Passed/);
  assert.match(texts.m000,/88 ms/);
  assert.match(texts.m001,/Failed/);
  assert.match(texts.m001,/fixture HTTP 503/);
  assert.match(texts.m002,/Not tested/);
  assert.match(texts.m002,/No/);
  const job=page.locator("section").filter({hasText:"Background jobs"}).first();
  assert.match(await job.innerText(),/completed_with_errors/);
  assert.match(await job.innerText(),/3 provider-advertised model entries/);
  const buttons=job.getByRole("button",{name:"View saved details"});
  assert.equal(await buttons.count(),2);
  await buttons.first().click();
  await page.getByLabel("Saved job items").waitFor({timeout:6000});
  assert.match(await page.getByLabel("Saved job items").innerText(),/fixture HTTP 503/);
  if(cycle===1){
   const maxRequests=page.getByRole("spinbutton",{name:"Test All maximum paid requests"});
   await maxRequests.waitFor({timeout:8000});
   assert.equal(await maxRequests.inputValue(),"100");
   await maxRequests.fill("1");
   assert.equal(await page.getByRole("button",{name:/Test All.*up to/}).isDisabled(),true);
   await maxRequests.fill("100");
   const benchmarkButton=page.getByRole("button",{name:/Review Model.*Cost Estimate/});
   await benchmarkButton.click();
   const estimate=page.getByRole("status").filter({hasText:"Preflight (no inference)"});
   await estimate.waitFor({timeout:12000});
   assert.match(await estimate.innerText(),/5 requests/);
   await page.getByRole("spinbutton",{name:"Models",exact:true}).fill("2");
   await estimate.waitFor({state:"hidden",timeout:3000});
   await benchmarkButton.click();
   await page.getByRole("status").filter({hasText:"Preflight (no inference)"}).waitFor({timeout:12000});
   assert.match(await page.getByRole("status").filter({hasText:"Preflight (no inference)"}).innerText(),/10 requests/);
   console.log("P0_PLAYWRIGHT_BUDGET_CONTROL_AND_PREFLIGHT_INVALIDATION_PASS");
  }
  const screenshot=path.join(dir,cycle===1?"after-first-opening.png":"after-closing-and-fresh-session.png");
  await page.screenshot({path:screenshot,fullPage:true,animations:"disabled"});
  fs.chmodSync(screenshot,0o600);
  const api=await page.request.get(BASE+"/api/all-models?q=fixture-ui&limit=100");
  assert.equal(api.status(),200);
  assert.equal((await api.json()).total,3);
  console.log("PLAYWRIGHT_PERSISTENT_CYCLE",cycle,"rows",3,"passed",1,"failed",1,"untested",1,"jobs",2);
  await context.close();
 }
 assert.deepEqual(issues,[]);
 console.log("PLAYWRIGHT_REOPENED_BROWSER_PERSISTENCE_PASS",dir);
}finally{
 await browser?.close().catch(()=>{});
 if(app){app.kill("SIGTERM");await Promise.race([once(app,"exit"),nap(3500)]);if(app.exitCode===null)app.kill("SIGKILL");}
 fs.rmSync(temp,{recursive:true,force:true});
}
})().catch(error=>{console.error("PLAYWRIGHT_ISOLATED_PERSISTENCE_FAILED",String(error.stack||error));process.exitCode=1});
