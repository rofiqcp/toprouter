const {chromium}=require('playwright');
const {execFileSync}=require('node:child_process');
const fs=require('node:fs');
(async()=>{
 const a=JSON.parse(execFileSync('pm2',['jlist'],{encoding:'utf8',env:{...process.env,PM2_HOME:'/home/sirobo/.pm2'},maxBuffer:25e6})).find(q=>q.name==='toprouter');
 const {SignJWT}=await import('jose');
 const tok=await new SignJWT({authenticated:true}).setProtectedHeader({alg:'HS256'}).setIssuedAt().setExpirationTime('5m').sign(new TextEncoder().encode(a.pm2_env.JWT_SECRET));
 const b=await chromium.launch({headless:true,executablePath:'/usr/bin/google-chrome',args:['--no-sandbox','--disable-dev-shm-usage']});
 for(const scenario of ['empty-list','provider-error']){
  const c=await b.newContext({viewport:{width:1440,height:900}});
  await c.addCookies([{name:'auth_token',value:tok,url:'http://127.0.0.1:20128',httpOnly:true}]);
  const p=await c.newPage();
  const signals=[];
  await p.route('**/api/providers',route=>route.fulfill({
    status:scenario==='empty-list'?200:503,
    contentType:'application/json',
    body:scenario==='empty-list'?JSON.stringify({connections:[]}):JSON.stringify({error:'synthetic provider list down'})
  }));
  p.on('response',r=>{if(r.url().endsWith('/v1/models'))signals.push(r.status())});
  await p.goto('http://127.0.0.1:20128/dashboard/basic-chat',{waitUntil:'domcontentloaded'});
  await p.waitForTimeout(4800);
  const body=await p.locator('body').innerText();
  const selectable=!body.includes('No model')&&!body.includes('Choose from connected providers');
  const file='/home/sirobo/toprouter/.qa-p21/playwright/26-basic-chat-'+scenario+'-desktop.png';
  await p.screenshot({path:file,fullPage:true});
  fs.chmodSync(file,0o600);
  console.log('SYNTHETIC_FALLBACK',scenario,'modelSelectable',selectable,'gatewayCatalogHTTP',JSON.stringify(signals),'screenshots',file);
  if(!selectable||!signals.includes(200))process.exitCode=2;
  await c.close();
 }
 await b.close();
})().catch(e=>{console.log('SYNTHETIC_FALLBACK_FATAL',e.message);process.exitCode=1});
