const {chromium}=require('playwright');
const {execFileSync}=require('node:child_process');
const fs=require('node:fs'),path=require('node:path');
const BASE=process.env.QA_BASE||'http://127.0.0.1:20128';
const DIR='/home/sirobo/toprouter/.qa-p0-safe/full-browser';
const routes=[
['01-dashboard','/dashboard'],['02-providers','/dashboard/providers'],
['03-combos','/dashboard/combos'],['26-all-models','/dashboard/all-models'],['04-endpoint','/dashboard/endpoint'],
['05-quotas','/dashboard/quota'],['06-usage-overview','/dashboard/usage?tab=overview'],
['07-usage-performance','/dashboard/usage?tab=performance'],['08-usage-traces','/dashboard/usage?tab=details'],
['09-console-log','/dashboard/console-log'],['10-proxy-pools','/dashboard/proxy-pools'],
['11-basic-chat','/dashboard/basic-chat'],['12-cli-tools','/dashboard/cli-tools'],
['15-token-saver','/dashboard/token-saver'],['16-translator','/dashboard/translator'],
['17-skills','/dashboard/skills'],['18-profile','/dashboard/profile'],
['19-media-web','/dashboard/media-providers/web'],['20-mitm','/dashboard/mitm'],
['21-provider-add','/dashboard/providers/new'],['22-pxpipe','/dashboard/pxpipe']
];
(async()=>{
 fs.mkdirSync(DIR,{recursive:true,mode:0o700});
 const raw=execFileSync('pm2',['jlist'],{env:{...process.env,PM2_HOME:'/home/sirobo/.pm2'},encoding:'utf8',maxBuffer:20*1024*1024});
 const env=JSON.parse(raw).find(x=>x.name==='toprouter')?.pm2_env;
 if(!env?.JWT_SECRET)throw Error('PM2 JWT secret inaccessible');
 const {SignJWT}=await import('jose');
 const token=await new SignJWT({authenticated:true}).setProtectedHeader({alg:'HS256'}).setIssuedAt().setExpirationTime('30m').sign(new TextEncoder().encode(env.JWT_SECRET));
 const browser=await chromium.launch({headless:true,executablePath:'/usr/bin/google-chrome',args:['--no-sandbox','--disable-dev-shm-usage']});
 const output=[];
 async function screenshotSet(viewport,device){
  const context=await browser.newContext({viewport,deviceScaleFactor:1,ignoreHTTPSErrors:true});
  await context.addCookies([{name:'auth_token',value:token,httpOnly:true,sameSite:'Lax',url:BASE}]);
  const page=await context.newPage();
  page.setDefaultTimeout(12000);
  let events=[];
  page.on('pageerror',e=>events.push({type:'pageerror',message:String(e.message).slice(0,250)}));
  page.on('console',e=>{if(e.type()==='error')events.push({type:'console',message:e.text().slice(0,250)})});
  page.on('response',r=>{if(r.status()>=500 && r.url().startsWith(BASE))events.push({type:'http'+r.status(),url:r.url().slice(0,220)})});
  for(const [name,route] of routes){
   if(process.env.P1_FOCUSED_QA==='true' && !['01-dashboard','03-combos','26-all-models'].includes(name))continue;
   if(device==='mobile'&&!['01-dashboard','02-providers','04-endpoint','07-usage-performance','08-usage-traces','03-combos','26-all-models'].includes(name))continue;
   const started=Date.now();
   try{
    const response=await page.goto(BASE+route,{waitUntil:'domcontentloaded',timeout:18000});
    await page.waitForTimeout(name.includes('performance')?3200:name.includes('traces')?2400:1600);
    const title=await page.title();
    const content=await page.locator('body').innerText({timeout:8000});
    const hasLogin=page.url().includes('/login');
    const relevant=content.slice(0,700).replace(/\s+/g,' ');
    const overlaps=await page.evaluate(()=>{
      const w=window.innerWidth,sw=document.documentElement.scrollWidth;
      const all=[...document.querySelectorAll('button,a,input,select,[role=button]')]
       .filter(e=>{const r=e.getBoundingClientRect();return r.width&&r.height&&r.top>=0&&r.top<window.innerHeight});
      return {screenWidth:w,documentWidth:sw,horizontalOverflow:sw>w+3,interactiveVisible:all.length,
       hiddenOutOfViewport:all.filter(e=>{const r=e.getBoundingClientRect();return r.right>w+3||r.left< -3}).length};
    });
    const file=path.join(DIR,name+'-'+device+'.png');
    await page.screenshot({path:file,fullPage:true,animations:'disabled',timeout:20000});
    fs.chmodSync(file,0o600);
    const item={name,device,url:page.url(),http:response?.status(),title,loginRedirect:hasLogin,
      durationMs:Date.now()-started,ui:overlaps,screenshot:path.relative('/home/sirobo/toprouter',file),excerpt:relevant,errors:events.splice(0)};
    output.push(item);
    console.log('QA_SCREEN',name,device,response?.status(),'login='+hasLogin,'overflow='+overlaps.horizontalOverflow,'errors='+item.errors.length,'ms='+item.durationMs);
   }catch(e){
    output.push({name,device,error:String(e.stack||e).slice(0,750),errors:events.splice(0)});
    console.log('QA_SCREEN_FAILED',name,device,String(e.message).slice(0,130));
   }
  }
  if(device==='desktop'){
   await page.goto(BASE+'/dashboard/usage?tab=performance',{waitUntil:'domcontentloaded'});
   await page.waitForTimeout(1500);
   try{
    await page.locator('select[aria-label="Rentang metrik"]').selectOption('1');
    await page.waitForTimeout(1900);
    const ok=(await page.locator('body').innerText()).includes('Provider Performance');
    output.push({type:'interaction',name:'performance-range-1h',ok});
    await page.screenshot({path:path.join(DIR,'13-performance-filtered-desktop.png'),fullPage:true});
    await page.locator('input[aria-label="Cari provider dan model"]').fill('does-not-exist-e2e');
    await page.waitForTimeout(500);
    output.push({type:'interaction',name:'performance-search',ok:(await page.locator('body').innerText()).includes('Belum ada rekaman')});
    await page.screenshot({path:path.join(DIR,'14-performance-search-desktop.png'),fullPage:true});
   }catch(e){output.push({type:'interaction',name:'performance-controls',ok:false,error:e.message})}
   let modelRequests=0;
   page.on('request',req=>{if(/\/api\/providers\/[^/]+\/models/.test(req.url()))modelRequests++});
   await page.goto(BASE+'/dashboard/basic-chat',{waitUntil:'domcontentloaded'});
   await page.waitForTimeout(5000);
   const modelLabel=await page.locator('body').innerText();
   const modelPresent=/[a-z0-9_-]+\/[a-z0-9_.:-]+/i.test(modelLabel) && !modelLabel.includes('Choose from connected providers');
   output.push({type:'interaction',name:'basic-chat-model-available',ok:modelPresent,modelRequests});
   console.log('QA_BASIC_CHAT_MODEL',modelPresent,'eagerModelsRequests',modelRequests);
   await page.screenshot({path:path.join(DIR,'23-basic-chat-model-loaded-desktop.png'),fullPage:true});
   try {
    await page.locator('button:has(span.material-symbols-outlined:text-is("expand_more"))').last().click();
    await page.getByText('Models',{exact:true}).waitFor({timeout:4000});
    const providersVisible=await page.locator('div.grid button').count();
    output.push({type:'interaction',name:'model-picker-interaction',ok:providersVisible>0,buttons:providersVisible});
    await page.screenshot({path:path.join(DIR,'24-basic-chat-model-picker-desktop.png'),fullPage:true});
   }catch(e){output.push({type:'interaction',name:'model-picker-interaction',ok:false,error:e.message})}
   await page.goto(BASE+'/dashboard/translator',{waitUntil:'domcontentloaded'});
   try {
    const editor=page.getByRole('textbox',{name:'Client Request editor'});
    await editor.fill('{"test":true,"n":2}');
    await page.getByRole('button',{name:'Format'}).first().click();
    const value=await editor.inputValue();
    const ok=value.includes('\n') && JSON.parse(value).test===true;
    output.push({type:'interaction',name:'translator-textarea-format',ok});
    console.log('QA_TRANSLATOR_EDITOR',ok);
    await page.screenshot({path:path.join(DIR,'25-translator-json-formatted-desktop.png'),fullPage:true});
   } catch(e) {
    output.push({type:'interaction',name:'translator-textarea-format',ok:false,error:e.message});
    console.log('QA_TRANSLATOR_EDITOR_FAILED',e.message);
   }
   await page.goto(BASE+'/dashboard/all-models',{waitUntil:'domcontentloaded'});
   await page.waitForTimeout(1100);
   const actions=['Import All','Test All','Delete All (Imported)','Deactivate All','Activate All'];
   const buttonLabels=await page.locator('main button').allTextContents();
   const buttonResults=actions.map(name=>buttonLabels.filter(text=>
     name==="Test All"?text.includes("Test All (up to "):text.trim().endsWith(name)).length);
   output.push({type:'interaction',name:'all-models-bulk-controls',ok:buttonResults.every(n=>n===1),actions:buttonResults});
   const sort=page.getByRole('combobox',{name:'Sort models'});
   await sort.selectOption('latency');
   output.push({type:'interaction',name:'all-models-sort',ok:await sort.inputValue()==='latency'});
   const catalog=await page.request.get(BASE+'/api/all-models?limit=1');
   const result=catalog.ok()?await catalog.json():{};
   output.push({type:'interaction',name:'all-models-imported-catalog',ok:catalog.status()===200&&result.total>=2000,total:result.total});
   const modelTest=await page.request.post(BASE+'/api/models/test',{data:{}});
   output.push({type:'interaction',name:'authorized-model-test-validation',ok:modelTest.status()===400,status:modelTest.status()});
   await page.screenshot({path:path.join(DIR,'27-all-models-sort-desktop.png'),fullPage:true});
   const leaderboard=page.getByRole('heading',{name:'Benchmark Leaderboard'});
   await leaderboard.waitFor({timeout:10000});
   const profile=page.getByRole('combobox',{name:'Benchmark profile'});
   await profile.selectOption('quality');
   const scoreSort=page.getByRole('combobox',{name:'Benchmark score sort'});
   await scoreSort.selectOption('fastest');
   const benchButton=page.getByRole('button',{name:/Benchmark All/});
   await benchButton.waitFor();
   const benchApi=await page.request.get(BASE+'/api/benchmark/leaderboard?profile=quality&sort=fastest');
   const benchData=benchApi.ok()?await benchApi.json():{};
   output.push({type:'interaction',name:'p2-benchmark-leaderboard',ok:benchApi.status()===200&&Array.isArray(benchData.rows)&&await benchButton.isEnabled(),total:benchData.total});
   const runApi=await page.request.post(BASE+'/api/benchmark/probe',{data:{}});
   output.push({type:'interaction',name:'p2-guarded-probe-no-paid-call',ok:runApi.status()===403,status:runApi.status()});
   const reject=await page.request.post(BASE+'/api/model-jobs',{data:{type:'benchmark-all',options:{maxModels:1,repeats:5,maxRequests:5,allowPaid:false}}});
   output.push({type:'interaction',name:'p2-paid-consent-required',ok:reject.status()===400,status:reject.status()});
   await page.screenshot({path:path.join(DIR,'29-p2-benchmark-leaderboard-desktop.png'),fullPage:true});
   const suite=await page.request.get(BASE+'/api/benchmark/conformance');
   const suiteResult=suite.ok()?await suite.json():{};
   output.push({type:'interaction',name:'p2-synthetic-protocol-fixtures',
    ok:suite.status()===200&&suiteResult.passed===6&&suiteResult.liveProviderVerified===false,
    passed:suiteResult.passed});
   const guard=await page.request.get(BASE+'/api/benchmark/canary');
   const guardResult=guard.ok()?await guard.json():{};
   output.push({type:'interaction',name:'p2-canary-production-shadow',
    ok:guard.status()===200&&guardResult.configuredPercent===0&&guardResult.benchmarkRouting==='shadow',
    guard:guardResult.guard?.suspended});
   const jobProtocol=page.getByRole('combobox',{name:'Benchmark job protocol'});
   await jobProtocol.selectOption('responses');
   const jobProfile=page.getByRole('combobox',{name:'Benchmark job profile'});
   await jobProfile.selectOption('stability');
   const concurrency=page.getByRole('combobox',{name:'Benchmark concurrency'});
   await concurrency.selectOption('4');
   const shortlist=page.getByRole('textbox',{name:'Benchmark model shortlist'});
   await shortlist.fill('testfixture/alpha\\ntestfixture/beta');
   output.push({type:'interaction',name:'p2-concurrency-shortlist-controls',
    ok:await concurrency.inputValue()==='4'&&await jobProtocol.inputValue()==='responses'&&
    (await shortlist.inputValue()).includes('testfixture/alpha')});
   await page.getByRole('button',{name:'Check Protocol Fixtures'}).click();
   await page.getByText('Synthetic fixtures 6/6').waitFor({timeout:8000});
   await page.getByRole('button',{name:'Canary Safety'}).click();
   await page.getByText('Canary 0%',{exact:false}).waitFor({timeout:8000});
   await page.screenshot({path:path.join(DIR,'30-p2-concurrency-canary-protocol-desktop.png'),fullPage:true});
   const health=await page.request.get(BASE+"/api/benchmark/health");
   const healthResult=health.ok()?await health.json():{};
   output.push({type:"interaction",name:"p2-v3-provider-health-redacted",
     ok:health.status()===200&&healthResult.totals?.models>=1&&
      !JSON.stringify(healthResult).includes("accessToken")&&
      !JSON.stringify(healthResult).includes("apiKey"),
     modelCount:healthResult.totals?.models});
   const maintenance=await page.request.get(BASE+"/api/benchmark/maintenance");
   const maintenanceData=maintenance.ok()?await maintenance.json():{};
   output.push({type:"interaction",name:"p2-v3-catalog-refresh-default-off",
    ok:maintenance.status()===200&&maintenanceData.enabled===false,enabled:maintenanceData.enabled});
   const preflight=await page.request.post(BASE+"/api/benchmark/preflight",{
     data:{profile:"latency",protocol:"chat",maxModels:1,repeats:5,maxOutputTokens:64}
   });
   const preview=preflight.ok()?await preflight.json():{};
   output.push({type:"interaction",name:"p2-v3-no-cost-preflight",
    ok:preflight.status()===200&&preview.plannedRequests===5&&preview.selected===1,
    budgetEstimate:preview.estimatedUsdConfiguredPrices});
   const nativeProtocol=page.getByRole("combobox",{name:"Benchmark job protocol"});
   await nativeProtocol.selectOption("anthropic");
   output.push({type:"interaction",name:"p2-v3-anthropic-native-selection",
     ok:await nativeProtocol.inputValue()==="anthropic"});
   await nativeProtocol.selectOption("gemini");
   output.push({type:"interaction",name:"p2-v3-gemini-native-selection",
     ok:await nativeProtocol.inputValue()==="gemini"});
   await nativeProtocol.selectOption("chat");
   const toolProfile=page.getByRole("combobox",{name:"Benchmark job profile"});
   await toolProfile.selectOption("tool");
   output.push({type:"interaction",name:"p2-v3-tool-functional-profile",
     ok:await toolProfile.inputValue()==="tool"});
   await page.screenshot({path:path.join(DIR,"31-p2-v3-native-tool-and-maintenance.png"),fullPage:true});
   const tabs=await page.locator('main button').allTextContents();
   output.push({type:'interaction',name:'p2-benchmark-action',ok:tabs.some(x=>x.trim().endsWith('Benchmark All'))});
   await page.goto(BASE+'/dashboard/combos',{waitUntil:'domcontentloaded'});
   const cooldown=page.getByRole('heading',{name:'Model Failure Protection',exact:true});
   await cooldown.waitFor({timeout:9000});
   output.push({type:'interaction',name:'combos-cooldown-panel',ok:await cooldown.count()===1});
   await page.screenshot({path:path.join(DIR,'28-combos-cooldown-desktop.png'),fullPage:true});
  }
  await context.close();
 }
 await screenshotSet({width:1440,height:900},'desktop');
 await screenshotSet({width:390,height:844},'mobile');
 await browser.close();
 const data={generatedAt:new Date().toISOString(),base:BASE,results:output,
   summary:{screens:output.filter(x=>x.screenshot).length,errors:output.filter(x=>x.error||x.errors?.length||x.loginRedirect||x.ui?.horizontalOverflow).length}};
 const report=path.join(DIR,'results.json');fs.writeFileSync(report,JSON.stringify(data,null,2));fs.chmodSync(report,0o600);
 const broken=output.filter(item =>
   (item.screenshot && (item.http!==200 || item.loginRedirect || item.ui?.horizontalOverflow || item.errors?.length)) ||
   (item.type==='interaction' && item.ok!==true) ||
   item.error
 );
 console.log('QA_SUMMARY',JSON.stringify({...data.summary,failedChecks:broken.length}),'REPORT',report);
 if(broken.length) { console.error('QA_ASSERTIONS_FAILED',JSON.stringify(broken.map(x=>({name:x.name,device:x.device,http:x.http,errors:x.errors?.length,ok:x.ok,error:x.error?.slice(0,130)}))));process.exitCode=1; }
})().catch(e=>{console.error('QA_FATAL',String(e.stack).slice(0,1000));process.exitCode=2});
