import { getAdapter } from "../db/driver.js";
const now=()=>new Date().toISOString();
let init;
export async function modelDb(){
  if(!init)init=(async()=>{
    const db=await getAdapter();
    const statements=[
      "CREATE TABLE IF NOT EXISTS modelcatalog(id TEXT PRIMARY KEY,provider TEXT NOT NULL,model TEXT NOT NULL,kind TEXT NOT NULL,name TEXT NOT NULL,source TEXT NOT NULL,enabled INTEGER NOT NULL DEFAULT 1,lastseen TEXT NOT NULL,lasttest TEXT,testok INTEGER,latencyms INTEGER,error TEXT)",
      "CREATE INDEX IF NOT EXISTS mc_provider ON modelcatalog(provider,kind)",
      "CREATE TABLE IF NOT EXISTS modeljobs(id TEXT PRIMARY KEY,type TEXT NOT NULL,state TEXT NOT NULL,options TEXT NOT NULL,total INTEGER NOT NULL DEFAULT 0,completed INTEGER NOT NULL DEFAULT 0,passed INTEGER NOT NULL DEFAULT 0,failed INTEGER NOT NULL DEFAULT 0,skipped INTEGER NOT NULL DEFAULT 0,leaseowner TEXT,leaseuntil TEXT,error TEXT,createdat TEXT NOT NULL,updatedat TEXT NOT NULL)",
      "CREATE INDEX IF NOT EXISTS mj_state ON modeljobs(state,createdat)",
      "CREATE UNIQUE INDEX IF NOT EXISTS mj_one_active_type ON modeljobs(type) WHERE state IN ('queued','running','paused','pausing','cancelling')",
      // A single active catalog mutation job across ALL types, even when
      // two different API processes insert concurrently.
      "CREATE UNIQUE INDEX IF NOT EXISTS mj_one_active_global ON modeljobs((1)) WHERE state IN ('queued','running','paused','pausing','cancelling')",
      "CREATE TABLE IF NOT EXISTS modeljobdispatches(id TEXT PRIMARY KEY,jobid TEXT NOT NULL,modelid TEXT NOT NULL,reservedusd REAL,estimated INTEGER NOT NULL,createdat TEXT NOT NULL)",
      "CREATE INDEX IF NOT EXISTS mjd_job ON modeljobdispatches(jobid)",
      "CREATE TABLE IF NOT EXISTS modeljobitems(id TEXT PRIMARY KEY,jobid TEXT NOT NULL,provider TEXT,modelid TEXT,connectionid TEXT,state TEXT NOT NULL DEFAULT 'queued',latencyms INTEGER,httpstatus INTEGER,error TEXT,updatedat TEXT NOT NULL)",
      "CREATE INDEX IF NOT EXISTS mji_job ON modeljobitems(jobid,state)",
      "CREATE TABLE IF NOT EXISTS modeljobimportresults(itemid TEXT PRIMARY KEY,jobid TEXT NOT NULL,modelcount INTEGER NOT NULL,source TEXT NOT NULL,updatedat TEXT NOT NULL)",
      "CREATE INDEX IF NOT EXISTS mjir_job ON modeljobimportresults(jobid)",
      "CREATE TABLE IF NOT EXISTS modelhealth(id TEXT PRIMARY KEY,state TEXT NOT NULL,failures INTEGER NOT NULL,untilms TEXT NOT NULL,probeowner TEXT,probeuntilms TEXT,reason TEXT,updatedat TEXT NOT NULL)"
    ];
    for(const sql of statements)await db.exec(sql);
    return db;
  })().catch(e=>{init=null;throw e});
  return init;
}
export const modelKey=(provider,model)=>String(provider).toLowerCase().slice(0,100)+"/"+String(model).slice(0,250);
export function cooldownPolicy(v){
  const number=(n,lo,hi,d)=>Number.isInteger(Number(n))?Math.max(lo,Math.min(hi,Number(n))):d;
  return {enabled:v?.enabled===true,durationSeconds:number(v?.durationSeconds,5,3600,30),
    threshold:number(v?.threshold,1,5,2)};
}
export async function readHealth(id){
  const db=await modelDb(),r=await db.get("SELECT * FROM modelhealth WHERE id=?",[id]);
  if(!r)return {id,state:"healthy",failures:0,untilms:"0"};
  return r.state==="cooldown"&&Number(r.untilms)<=Date.now()?{...r,state:"probe"}:r;
}
export async function recordHealth(id,result,policy){
 const db=await modelDb(),status=Number(result.status)||0;
 const qualifies=[408,429,502,503,504].includes(status)||result.reason==="timeout";
 if(!result.ok&&!qualifies)return readHealth(id);
 const success=result.ok?1:0,threshold=policy.threshold||2;
 const expiry=String(Date.now()+(policy.durationSeconds||30)*1000);
 // The upsert increments failure count atomically. Two simultaneous 503s
 // cannot overwrite the streak back to one (on either SQLite or PostgreSQL).
 const values=[id,success?"healthy":threshold<=1?"cooldown":"healthy",
  success?0:1,success?"0":threshold<=1?expiry:"0",
  String(result.reason||status).slice(0,90),now(),
  success,success,threshold,success,threshold,expiry];
 const sql=[
  "INSERT INTO modelhealth(id,state,failures,untilms,probeowner,probeuntilms,reason,updatedat)",
  "VALUES(?,?,?,?,NULL,'0',?,?)",
  "ON CONFLICT(id) DO UPDATE SET",
  "failures=CASE WHEN ?=1 THEN 0 ELSE modelhealth.failures+1 END,",
  "state=CASE WHEN ?=1 THEN 'healthy' WHEN modelhealth.failures+1>=? THEN 'cooldown' ELSE modelhealth.state END,",
  "untilms=CASE WHEN ?=1 THEN '0' WHEN modelhealth.failures+1>=? THEN ? ELSE modelhealth.untilms END,",
  "probeowner=NULL,probeuntilms='0',reason=excluded.reason,updatedat=excluded.updatedat"
 ].join(" ");
 await db.run(sql,values);
 return readHealth(id);
}
export async function claimProbe(id,owner){
 const db=await modelDb(),time=Date.now();
 const changed=await db.run("UPDATE modelhealth SET probeowner=?,probeuntilms=?,state='probe',updatedat=? WHERE id=? AND untilms <= ? AND (probeowner IS NULL OR probeuntilms < ?)",
 [owner,String(time+120000),now(),id,String(time),String(time)]);
 return changed.changes===1;
}
export async function resetHealth(id){
 const db=await modelDb();await db.run("DELETE FROM modelhealth WHERE id=?",[id]);
}
export async function allHealth(){
 const db=await modelDb();return db.all("SELECT * FROM modelhealth ORDER BY updatedat DESC LIMIT 1000");
}
export async function modelCatalog({q="",provider="",sort="provider",limit=100,offset=0}={}){
 const db=await modelDb(),where=[],args=[];
 if(provider){where.push("provider=?");args.push(String(provider).slice(0,100));}
 if(q){where.push("(LOWER(id) LIKE ? OR LOWER(name) LIKE ?)");args.push("%"+String(q).toLowerCase().slice(0,90)+"%","%"+String(q).toLowerCase().slice(0,90)+"%");}
 const filter=where.length?" WHERE "+where.join(" AND "):"";
 const count=await db.get("SELECT COUNT(*) AS total FROM modelcatalog"+filter,args);
 limit=Math.max(1,Math.min(250,Number(limit)||100));offset=Math.max(0,Number(offset)||0);
 const allowed={provider:"provider ASC,model ASC",latency:"CASE WHEN latencyms IS NULL THEN 1 ELSE 0 END,latencyms ASC,provider ASC",
  "last-test":"CASE WHEN lasttest IS NULL THEN 1 ELSE 0 END,lasttest DESC",
  status:"CASE WHEN testok=1 THEN 0 WHEN testok=0 THEN 1 ELSE 2 END,latencyms ASC",
  model:"model ASC,provider ASC"};
 const order=allowed[sort]||allowed.provider;
 const models=await db.all("SELECT * FROM modelcatalog"+filter+" ORDER BY "+order+" LIMIT ? OFFSET ?",[...args,limit,offset]);
 return {models,total:Number(count.total),limit,offset};
}
export async function saveCatalog({provider,model,kind="llm",name,source="import"}){
 const db=await modelDb(),id=modelKey(provider,model);
 await db.run("INSERT INTO modelcatalog(id,provider,model,kind,name,source,enabled,lastseen) VALUES(?,?,?,?,?,?,1,?) ON CONFLICT(id) DO UPDATE SET lastseen=excluded.lastseen,name=excluded.name,kind=excluded.kind",
 [id,String(provider).slice(0,100),String(model).slice(0,250),String(kind).slice(0,30),String(name||model).slice(0,250),source,now()]);
 return id;
}
// Bulk upsert for provider catalogs (often thousands of model IDs). One
// transaction per chunk instead of one network round trip to PG per model.
// Existing manual enabled/disabled state and test results are never overwritten.
export async function saveCatalogBatch(provider,rawModels){
 const db=await modelDb(),unique=new Map();
 for(const m of (Array.isArray(rawModels)?rawModels:[]).slice(0,20000)){
  const model=typeof m==="string"?m:m?.id||m?.model||m?.name;
  if(typeof model!=="string"||!model||model.length>240)continue;
  const kind=typeof m==="object"&&m!==null?String(m.kind||m.type||"llm"):"llm";
  const name=typeof m==="object"&&m!==null?(m.display_name||m.name||model):model;
  const id=modelKey(provider,model);
  unique.set(id,[id,String(provider).slice(0,100),model,
   String(kind).slice(0,30),String(name).slice(0,250),"import",now()]);
 }
 const list=[...unique.values()];
 for(let i=0;i<list.length;i+=60){
  const chunk=list.slice(i,i+60);
  const values=chunk.flat();
  const sql="INSERT INTO modelcatalog(id,provider,model,kind,name,source,enabled,lastseen) VALUES "+
   chunk.map(()=>"(?,?,?,?,?,?,1,?)").join(",")+
   " ON CONFLICT(id) DO UPDATE SET lastseen=excluded.lastseen,name=excluded.name,kind=excluded.kind";
  await db.run(sql,values);
 }
 return list.length;
}
export async function saveCatalogTest(id,{ok,latencyMs,status,error}){
 const db=await modelDb();
 await db.run("UPDATE modelcatalog SET lasttest=?,testok=?,latencyms=?,error=? WHERE id=?",
 [now(),ok?1:0,Number.isFinite(latencyMs)?Math.round(latencyMs):null,
  String(error||"").replace(/(?:sk-(?:proj-)?[a-zA-Z0-9_-]{12,}|Bearer\s+[a-zA-Z0-9_-]{12,})/ig,"[redacted]").slice(0,200)||null,id]);
}
export async function deleteCatalog(mode){
 const db=await modelDb();
 if(mode==="clear-imported")return db.run("DELETE FROM modelcatalog WHERE source='import'");
 if(mode==="deactivate-all")return db.run("UPDATE modelcatalog SET enabled=0 WHERE enabled=1");
 if(mode==="activate-all")return db.run("UPDATE modelcatalog SET enabled=1 WHERE enabled=0");
 throw Error("invalid mode");
}
