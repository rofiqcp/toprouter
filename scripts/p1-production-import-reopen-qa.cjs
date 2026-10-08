const {chromium}=require("playwright");
const {execFileSync}=require("node:child_process");
const fs=require("node:fs"),path=require("node:path");
const BASE="http://127.0.0.1:20128";
const DIR="/home/sirobo/toprouter/.qa-p1-persistence/live-import";
const nap=ms=>new Promise(r=>setTimeout(r,ms));
const until=async(fn,ms=800000)=>{const end=Date.now()+ms;while(Date.now()<end){const value=await fn();if(value)return value;await nap(3000)}throw Error("Live provider-list import exceeded audit wait budget; job may continue in background worker")};
(async()=>{
 if(!process.argv.includes("--allow-metadata-import"))throw Error("This script will request live provider model lists; pass --allow-metadata-import explicitly");
 fs.mkdirSync(DIR,{recursive:true,mode:0o700});fs.chmodSync(DIR,0o700);
 const apps=JSON.parse(execFileSync("pm2",["jlist"],{env:{...process.env,PM2_HOME:"/home/sirobo/.pm2"},encoding:"utf8",maxBuffer:25000000}));
 const env=apps.find(x=>x.name==="toprouter")?.pm2_env;
 if(!env?.JWT_SECRET)throw Error("Active authenticated dashboard configuration unavailable");
 const {SignJWT}=await import("jose");
 const token=await new SignJWT({authenticated:true}).setProtectedHeader({alg:"HS256"}).setIssuedAt().setExpirationTime("30m")
  .sign(new TextEncoder().encode(env.JWT_SECRET));
 const browser=await chromium.launch({headless:true,executablePath:"/usr/bin/google-chrome",args:["--no-sandbox","--disable-dev-shm-usage"]});
 let context1,context2;
 const errors=[];
 try{
  async function context(){
   const c=await browser.newContext({viewport:{width:1440,height:900},deviceScaleFactor:1});
   await c.addCookies([{name:"auth_token",value:token,httpOnly:true,sameSite:"Lax",url:BASE}]);
   return c;
  }
  context1=await context();const page=await context1.newPage();
  page.on("pageerror",e=>errors.push(String(e.message).slice(0,150)));
  const start=await page.goto(BASE+"/dashboard/all-models",{waitUntil:"domcontentloaded",timeout:22000});
  if(start?.status()!==200)throw Error("All Models did not return 200");
  const list=async(p)=>{const r=await p.request.get(BASE+"/api/model-jobs",{timeout:15000});if(!r.ok())throw Error("Jobs API "+r.status());return (await r.json()).jobs||[]};
  const previous=new Set((await list(page)).map(x=>x.id));
  const countResponse=await page.request.get(BASE+"/api/all-models?limit=1");
  const baseline=(await countResponse.json()).total;
  const button=page.locator("main button").filter({hasText:"Import All"}).first();
  await button.waitFor({timeout:24000});
  page.once("dialog",d=>d.accept());
  await button.click();
  const job=await until(async()=>{const jobs=await list(page);return jobs.find(x=>x.type==="import-all"&&!previous.has(x.id))||null},25000);
  console.log("REAL_IMPORT_JOB_CREATED",JSON.stringify({state:job.state,options:job.options,baselineModels:baseline}));
  const before=path.join(DIR,"01-import-started.png");
  await page.screenshot({path:before,fullPage:true,animations:"disabled"});fs.chmodSync(before,0o600);
  await context1.close();context1=null;
  console.log("BROWSER_TAB_CLOSED_WORKER_MUST_CONTINUE",job.id.slice(0,8));
  context2=await context();const reopen=await context2.newPage();
  reopen.on("pageerror",e=>errors.push(String(e.message).slice(0,150)));
  const response=await reopen.goto(BASE+"/dashboard/all-models",{waitUntil:"domcontentloaded",timeout:22000});
  if(response?.status()!==200)throw Error("Fresh-session All Models "+response?.status());
  const started=path.join(DIR,"02-import-after-browser-reopened.png");
  await reopen.screenshot({path:started,fullPage:true,animations:"disabled"});fs.chmodSync(started,0o600);
  let lastState="",lastCount=-1;
  const done=await until(async()=>{
   const current=(await list(reopen)).find(x=>x.id===job.id);
   if(!current)throw Error("Persisted Import All job disappeared from the API");
   if(current.state!==lastState||current.completed!==lastCount){
    lastState=current.state;lastCount=current.completed;
    console.log("IMPORT_PROGRESS",current.state,current.completed+"/"+current.total,"passed",current.passed,"failed",current.failed,"advertised",current.reportedModels||0);
   }
   return ["completed","completed_with_errors","failed","cancelled"].includes(current.state)?current:null;
  });
  const records=await reopen.request.get(BASE+"/api/all-models?limit=1");
  const after=(await records.json()).total;
  if(after<baseline)throw Error("Import unexpectedly removed catalog rows");
  if(done.total<1||done.completed!==done.total)throw Error("Import did not finish all connection tasks");
  if(done.failed&&done.state!=="completed_with_errors")throw Error("Failed provider listings not honestly represented");
  await reopen.reload({waitUntil:"domcontentloaded"});
  await reopen.waitForTimeout(1400);
  const jobText=await reopen.locator("main").last().innerText();
  if(!jobText.includes("provider-advertised model entries"))throw Error("Imported model entry counts missing after reload");
  await reopen.getByRole("button",{name:"View saved details"}).first().click();
  await reopen.getByLabel("Saved job items").waitFor({timeout:10000});
  const saved=(await reopen.getByLabel("Saved job items").innerText());
  if(!saved.includes("model entries")&&done.passed>0)throw Error("Account-level saved count unavailable");
  const detail=await reopen.request.get(BASE+"/api/model-jobs/"+encodeURIComponent(job.id));
  if(!detail.ok())throw Error("Saved job details API inaccessible");
  const jobDetail=(await detail.json()).job;
  if(jobDetail.items.length!==done.total)throw Error("Imported account item detail count mismatch");
  if(jobDetail.reportedModels!==done.reportedModels)throw Error("Model report count did not persist after reload");
  const afterShot=path.join(DIR,"03-import-finished-and-reopened.png");
  await reopen.screenshot({path:afterShot,fullPage:true,animations:"disabled"});fs.chmodSync(afterShot,0o600);
  const summary={result:done.state,baseline,finalModels:after,accounts:done.total,
   successfulAccounts:done.passed,failedAccounts:done.failed,
   providerModelEntries:done.reportedModels,details:jobDetail.items.length,
   browserRestored:true,consoleErrors:errors.length,
   failedByProvider:jobDetail.items.filter(x=>x.state==="failed").map(x=>({
    provider:x.provider,errorCategory:/HTTP 401/.test(x.error||"")?"401":/HTTP 404/.test(x.error||"")?"404":
     /HTTP 400/.test(x.error||"")?"400":/empty model catalog/i.test(x.error||"")?"empty":"other"
   }))};
  fs.writeFileSync(path.join(DIR,"production-import-result.json"),JSON.stringify(summary,null,2),{mode:0o600});
  console.log("PRODUCTION_IMPORT_SAVED_AFTER_REOPEN",JSON.stringify({...summary,failedByProvider:undefined}));
  if(errors.length)throw Error("Browser JavaScript errors: "+errors.join("; ").slice(0,240));
 }finally{
  await context1?.close().catch(()=>{});
  await context2?.close().catch(()=>{});
  await browser.close();
 }
})().catch(e=>{console.error("PRODUCTION_IMPORT_AUDIT_FAILED",String(e.stack||e).slice(0,700));process.exitCode=1});
