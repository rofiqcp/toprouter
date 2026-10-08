const {chromium}=require('playwright');
const fs=require('node:fs'),path=require('node:path');
const BASE=process.env.QA_BASE||'http://127.0.0.1:21050';
const DIR='/home/sirobo/toprouter/.qa-p1';
(async()=>{
 fs.mkdirSync(DIR,{recursive:true,mode:0o700});
 const {SignJWT}=await import('jose');
 const token=await new SignJWT({authenticated:true}).setProtectedHeader({alg:'HS256'}).setIssuedAt()
  .setExpirationTime('10m').sign(new TextEncoder().encode('p1-preview-only-safe-random-20261008'));
 const browser=await chromium.launch({headless:true,executablePath:'/usr/bin/google-chrome',args:['--no-sandbox','--disable-dev-shm-usage']});
 const checks=[];
 for(const [device,viewport] of [['desktop',{width:1440,height:900}],['mobile',{width:390,height:844}]]){
  const ctx=await browser.newContext({viewport,deviceScaleFactor:1});
  await ctx.addCookies([{name:'auth_token',value:token,httpOnly:true,url:BASE,sameSite:'Lax'}]);
  const page=await ctx.newPage(),errors=[];
  page.on('pageerror',e=>errors.push('JS '+e.message));
  page.on('console',e=>{if(e.type()==='error')errors.push('Console '+e.text().slice(0,170))});
  page.on('response',r=>{if(r.status()>=500&&r.url().startsWith(BASE))errors.push('HTTP '+r.status())});
  for(const [name,route] of [['all-models','/dashboard/all-models'],['combos','/dashboard/combos'],['providers','/dashboard/providers'],['performance','/dashboard/usage?tab=performance']]){
   errors.length=0;
   const res=await page.goto(BASE+route,{waitUntil:'domcontentloaded',timeout:20000});
   await page.waitForTimeout(1500);
   const body=await page.locator('body').innerText();
   const ui=await page.evaluate(()=>({documentWidth:document.documentElement.scrollWidth,viewport:innerWidth}));
   const file=path.join(DIR,device+'-'+name+'.png');
   await page.screenshot({path:file,fullPage:true,animations:'disabled'});
   fs.chmodSync(file,0o600);
   const good=res.status()===200&&!page.url().includes('/login')&&ui.documentWidth<=ui.viewport+3&&!errors.length;
   checks.push({device,name,status:res.status(),good,overflow:ui.documentWidth>ui.viewport+3,errors:[...errors],excerpt:body.slice(0,120)});
   console.log('P1_SCREEN',device,name,'HTTP',res.status(),'OK',good,'errors',errors.length,'horizontalOverflow',ui.documentWidth>ui.viewport+3);
  }
  if(device==='desktop'){
   await page.goto(BASE+'/dashboard/combos',{waitUntil:'domcontentloaded'});
   await page.waitForTimeout(600);
   const title=page.getByText('Model Failure Protection');
   const ok=await title.count()>0;
   checks.push({interaction:'combo-cooldown-controls',good:ok});console.log('P1_CONTROLS_COMBO',ok);
   await page.goto(BASE+'/dashboard/all-models',{waitUntil:'domcontentloaded'});
   await page.waitForTimeout(500);
   const actions=['Import All','Test All','Delete Imported','Deactivate All'];
   const count=(await Promise.all(actions.map(a=>page.getByRole('button',{name:a}).count()))).filter(Boolean).length;
   checks.push({interaction:'all-models-actions',good:count===4});console.log('P1_CONTROLS_ALL_MODELS',count+'/4');
   const [catalog,jobs,health]=await Promise.all([
    page.request.get(BASE+'/api/all-models'),
    page.request.get(BASE+'/api/model-jobs'),
    page.request.get(BASE+'/api/model-health')
   ]);
   const okApi=[catalog.status(),jobs.status(),health.status()].every(s=>s===200);
   checks.push({interaction:'authenticated-api',good:okApi});
   console.log('P1_AUTHENTICATED_APIS',catalog.status(),jobs.status(),health.status());
  }
  await ctx.close();
 }
 await browser.close();
 const failure=checks.filter(x=>!x.good);
 fs.writeFileSync(path.join(DIR,'results.json'),JSON.stringify({checks,failed:failure.length},null,2));
 console.log('P1_PLAYWRIGHT_DONE',checks.length,'passed',checks.length-failure.length,'failed',failure.length);
 if(failure.length)process.exitCode=2;
})().catch(e=>{console.error('P1_PLAYWRIGHT_FATAL',e.message);process.exitCode=1});
