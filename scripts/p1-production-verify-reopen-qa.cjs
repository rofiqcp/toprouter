const {chromium}=require("playwright");
const {execFileSync}=require("node:child_process");
const fs=require("node:fs"),path=require("node:path");
const BASE="http://127.0.0.1:20128",DIR="/home/sirobo/toprouter/.qa-p1-persistence/live-import";
(async()=>{
 fs.mkdirSync(DIR,{recursive:true,mode:0o700});
 const apps=JSON.parse(execFileSync("pm2",["jlist"],{env:{...process.env,PM2_HOME:"/home/sirobo/.pm2"},encoding:"utf8",maxBuffer:25000000}));
 const secret=apps.find(x=>x.name==="toprouter")?.pm2_env?.JWT_SECRET;
 if(!secret)throw Error("Dashboard auth secret not accessible");
 const {SignJWT}=await import("jose");
 const token=await new SignJWT({authenticated:true}).setProtectedHeader({alg:"HS256"})
  .setIssuedAt().setExpirationTime("20m").sign(new TextEncoder().encode(secret));
 const browser=await chromium.launch({headless:true,executablePath:"/usr/bin/google-chrome",args:["--no-sandbox","--disable-dev-shm-usage"]});
 const pageErrors=[];
 let expected;
 try{
  for(let i=1;i<=2;i++){
   const context=await browser.newContext({viewport:{width:1440,height:900}});
   await context.addCookies([{name:"auth_token",value:token,httpOnly:true,sameSite:"Lax",url:BASE}]);
   const page=await context.newPage();
   page.on("pageerror",e=>pageErrors.push(String(e.message).slice(0,120)));
   const response=await page.goto(BASE+"/dashboard/all-models",{waitUntil:"domcontentloaded",timeout:25000});
   if(response?.status()!==200)throw Error("All Models page not HTTP 200");
   await page.getByRole("heading",{name:/All Models/}).waitFor({timeout:15000});
   await page.waitForTimeout(1300);
   const jobsRequest=await page.request.get(BASE+"/api/model-jobs");
   if(jobsRequest.status()!==200)throw Error("Job listing inaccessible");
   const jobs=(await jobsRequest.json()).jobs||[];
   const latest=jobs.find(j=>j.type==="import-all");
   if(!latest||latest.total!==68||latest.completed!==68)throw Error("Latest Import All not saved or incomplete");
   const list=await page.request.get(BASE+"/api/all-models?limit=1");
   const count=(await list.json()).total;
   if(count<2340)throw Error("Model catalog regressed after import");
   const detailResponse=await page.request.get(BASE+"/api/model-jobs/"+encodeURIComponent(latest.id));
   if(detailResponse.status()!==200)throw Error("Saved import details inaccessible");
   const detail=(await detailResponse.json()).job;
   if(detail.items.length!==68||detail.reportedModels!==latest.reportedModels)throw Error("Saved account listings mismatch");
   await page.getByText("provider-advertised model entries",{exact:false}).first().waitFor({timeout:12000});
   const view=page.getByRole("button",{name:"View saved details"}).first();
   await view.click();
   const itemText=await page.getByLabel("Saved job items").innerText();
   if(!itemText.includes("model entries"))throw Error("Per-account imported counts absent from reloaded UI");
   const shot=path.join(DIR,i===1?"03-import-finished-and-reopened.png":"04-import-fresh-browser-session.png");
   await page.screenshot({path:shot,fullPage:true,animations:"disabled"});
   fs.chmodSync(shot,0o600);
   const result={models:count,accounts:latest.total,success:latest.passed,failed:latest.failed,
    reported:latest.reportedModels,state:latest.state,accountDetails:detail.items.length};
   if(i===1)expected=result;else if(JSON.stringify(expected)!==JSON.stringify(result))throw Error("Reloaded job/catalog data changed");
   console.log("PRODUCTION_IMPORT_FRESH_SESSION",i,JSON.stringify(result));
   if(i===1) {
    const errors=detail.items.filter(x=>x.state==="failed").map(x=>({
     provider:x.provider,category:/HTTP 401/.test(x.error||"")?"401":
      /HTTP 404/.test(x.error||"")?"404":/HTTP 400/.test(x.error||"")?"400":
      /empty model catalog/i.test(x.error||"")?"empty":"other"
    }));
    fs.writeFileSync(path.join(DIR,"production-import-result.json"),JSON.stringify({...result,errors},null,2),{mode:0o600});
   }
   await context.close();
  }
  if(pageErrors.length)throw Error("JavaScript page errors "+pageErrors.join(",").slice(0,230));
  console.log("LIVE_IMPORT_BROWSER_REOPEN_VERIFIED",JSON.stringify(expected));
 }finally{await browser.close()}
})().catch(e=>{console.error("LIVE_IMPORT_REOPEN_VERIFICATION_FAILED",String(e.stack||e).slice(0,800));process.exitCode=1});
