const {chromium}=require('playwright');
const {execFileSync}=require('node:child_process');
(async()=>{
 const data=JSON.parse(execFileSync('pm2',['jlist'],{env:{...process.env,PM2_HOME:'/home/sirobo/.pm2'},encoding:'utf8',maxBuffer:25e6}));
 const jwt=data.find(p=>p.name==='toprouter')?.pm2_env?.JWT_SECRET;
 const {SignJWT}=await import('jose');
 const tok=await new SignJWT({authenticated:true}).setProtectedHeader({alg:'HS256'}).setIssuedAt().setExpirationTime('3m').sign(new TextEncoder().encode(jwt));
 const browser=await chromium.launch({headless:true,executablePath:'/usr/bin/google-chrome',args:['--no-sandbox','--disable-dev-shm-usage']});
 for(let i=0;i<3;i++){
  const ctx=await browser.newContext();
  await ctx.addCookies([{name:'auth_token',value:tok,url:'http://127.0.0.1:20128',httpOnly:true}]);
  const p=await ctx.newPage();const errs=[];
  p.on('requestfailed',r=>errs.push({domain:new URL(r.url()).hostname,kind:r.resourceType(),failure:r.failure()?.errorText}));
  p.on('pageerror',e=>errs.push({js:e.message}));
  p.on('console',e=>{if(e.type()==='error')errs.push({console:e.text().slice(0,170)})});
  const response=await p.goto('http://127.0.0.1:20128/dashboard',{waitUntil:'domcontentloaded',timeout:15000});
  await p.waitForTimeout(2500);
  console.log('DASHBOARD_REVISIT',i+1,'HTTP',response.status(),'errors',JSON.stringify(errs).slice(0,850));
  await ctx.close();
 }
 await browser.close();
})().catch(e=>{console.log('QA_REVISIT_FAILURE',e.message);process.exitCode=1});
