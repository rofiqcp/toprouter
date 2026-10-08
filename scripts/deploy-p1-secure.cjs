#!/usr/bin/env node
// Production frontend-only release; P2.1 backend stays online and in shadow mode.
const {execFileSync}=require('node:child_process');
const {existsSync,copyFileSync,chmodSync,readFileSync}=require('node:fs');
const {join}=require('node:path');
const root=join(__dirname,'..'),home='/home/sirobo/.pm2';
const old=join(root,'.next-p1-stable-prod','standalone','custom-server.js');
const next=join(root,'.next-p1-secure-prod','standalone','custom-server.js');
const env={...process.env,PM2_HOME:home};
function call(args,environment=env){return execFileSync('pm2',args,{cwd:root,env:environment,encoding:'utf8',timeout:60000});}
function info(){return JSON.parse(call(['jlist']));}
function take(p){
  if(!p || p.pm2_env.status!=='online')throw Error('Production app unavailable');
  const e={};
  for(const [k,v] of Object.entries(p.pm2_env))
    if(/^[A-Z][A-Z0-9_]*$/.test(k) && (typeof v==='string'||typeof v==='number'))e[k]=String(v);
  return {path:p.pm2_env.pm_exec_path,env:e};
}
async function healthy(url,want=200){
  for(let i=0;i<42;i++){
    try{const x=await fetch(url,{signal:AbortSignal.timeout(2200),cache:'no-store'});if(x.status===want)return;}catch{}
    await new Promise(r=>setTimeout(r,300));
  }
  throw Error('Health check failed '+url);
}
function start(script,previous,nextMode=false){
 const e={...env,...previous.env,PORT:'20128',HOSTNAME:'0.0.0.0',
  NEXT_DIST_DIR:nextMode?'.next-p1-secure-prod':'.next-p1-stable-prod',ENABLE_TRACE_INSPECTION:'true'};
 call(['start',script,'--name','toprouter','--cwd',root,'--max-memory-restart','1G','--kill-timeout','15000'],e);
}
(async()=>{
 const apps=info(),front=take(apps.find(p=>p.name==='toprouter'));
 const backend=take(apps.find(p=>p.name==='toprouter-backend'));
 if(front.path!==old||!existsSync(old)||!existsSync(next))throw Error('Unexpected active frontend or missing build');
 if(backend.env.TOPROUTER_SMART_ROUTING_MODE!=='shadow'||backend.env.TOPROUTER_RETRY_BUDGET_ENFORCE!=='false')
  throw Error('Refusing to overwrite non-shadow routing environment');
 const manifest=JSON.parse(readFileSync(join(root,'.next-p1-secure-prod','routes-manifest.json'),'utf8')).rewrites;
 const rules=Array.isArray(manifest)?manifest:Object.values(manifest||{}).filter(Array.isArray).flat();
 if(!rules.some(r=>r.source==='/v1/:path*' && String(r.destination).startsWith('http://127.0.0.1:3030/')))
  throw Error('Missing frontend backend proxy rewrite');
 await healthy('http://127.0.0.1:20128/api/health');
 await healthy('http://127.0.0.1:3030/v1/models');
 console.log('P1_SECURE_PRECHECK_PASS previous=p1-stable future=p1-secure shadow=true');
 if(!process.argv.includes('--deploy')){console.log('DRY_RUN_NO_CHANGES');return;}
 call(['save']);
 const backup=join(home,'backup-before-p1secure-'+new Date().toISOString().replace(/[:.]/g,'-')+'.json');
 copyFileSync(join(home,'dump.pm2'),backup);chmodSync(backup,0o600);
 let changed=false;
 try{
   call(['stop','toprouter']);call(['delete','toprouter']);changed=true;
   start(next,front,true);
   await healthy('http://127.0.0.1:20128/api/health');
   await healthy('http://127.0.0.1:20128/v1/models');
   for(const uri of ['/api/keys','/api/usage/performance','/api/usage/request-details/no-such-id'])
      await healthy('http://127.0.0.1:20128'+uri,401);
   const probe=await fetch('http://127.0.0.1:20128/api/models/test',{
     method:'POST',headers:{'Content-Type':'application/json'},
     body:'{}',signal:AbortSignal.timeout(5000)
   });
   if(probe.status!==401)throw Error('Anonymous paid model tester must return HTTP 401');
   const other=await fetch('http://127.0.0.1:20128/api/providers/example/test-models',{
     method:'POST',headers:{'Content-Type':'application/json'},
     body:'{}',signal:AbortSignal.timeout(5000)
   });
   if(other.status!==401)throw Error('Anonymous provider test-models must return HTTP 401');

   const current=take(info().find(p=>p.name==='toprouter'));
   if(current.path!==next)throw Error('Frontend PM2 launch path mismatch');
   for(const k of ['JWT_SECRET','API_KEY_SECRET','MACHINE_ID_SALT','DATABASE_URL']){
     if(current.env[k]!==front.env[k])throw Error('Unexpected environment change in '+k);
   }
   call(['save']);chmodSync(join(home,'dump.pm2'),0o600);
   console.log('P1_SECURE_PRODUCTION_ACTIVE front=20128 backend=3030');
 }catch(e){
   console.error('P1_SECURE_DEPLOY_FAILED',e.message);
   if(changed){
     try{call(['delete','toprouter']);}catch{}
     try{start(old,front,false);await healthy('http://127.0.0.1:20128/api/health');
       call(['save']);chmodSync(join(home,'dump.pm2'),0o600);console.log('P1_SECURE_ROLLBACK_OK');}
     catch(r){console.error('P1_SECURE_ROLLBACK_FAILED',r.message);}
   }
   process.exitCode=1;
 }
})().catch(e=>{console.error('P1_SECURE_ABORT',e.message);process.exitCode=1});
