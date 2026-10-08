const {chromium}=require('playwright');
const {execFileSync}=require('node:child_process');
(async()=>{
 const a=JSON.parse(execFileSync('pm2',['jlist'],{encoding:'utf8',env:{...process.env,PM2_HOME:'/home/sirobo/.pm2'},maxBuffer:25e6})).find(q=>q.name==='toprouter');
 const {SignJWT}=await import('jose');
 const tok=await new SignJWT({authenticated:true}).setProtectedHeader({alg:'HS256'}).setIssuedAt().setExpirationTime('5m').sign(new TextEncoder().encode(a.pm2_env.JWT_SECRET));
 const browser=await chromium.launch({headless:true,executablePath:'/usr/bin/google-chrome',args:['--no-sandbox','--disable-dev-shm-usage']});
 for(let i=0;i<3;i++){
  const c=await browser.newContext();
  await c.addCookies([{name:'auth_token',value:tok,url:'http://127.0.0.1:20128',httpOnly:true}]);
  const p=await c.newPage();const signals=[];
  p.on('response',r=>{if(/\/api\/providers($|\?)|\/v1\/models/.test(r.url()))signals.push({path:new URL(r.url()).pathname,status:r.status()})});
  p.on('requestfailed',r=>{if(/\/api\/providers|\/v1\/models/.test(r.url()))signals.push({path:new URL(r.url()).pathname,error:r.failure()?.errorText})});
  const started=Date.now();
  await p.goto('http://127.0.0.1:20128/dashboard/basic-chat',{waitUntil:'domcontentloaded'});
  for(const delay of [1000,3000,7000]){
    await p.waitForTimeout(delay===1000?1000:delay===3000?2000:4000);
    const val=await p.locator('body').innerText();
    const label=await p.locator('button').allTextContents();
    console.log('MODEL_DIAGNOSTIC',i+1,'elapsedMs',Date.now()-started,'noModel',val.includes('No model'),'selectorMissing',val.includes('Choose from connected providers'),'signals',JSON.stringify(signals));
  }
  await c.close();
 }
 await browser.close();
})().catch(e=>{console.log('DIAGNOSTIC_FAILED',e.message);process.exitCode=1});
