import { firstRow, resultRows, withTransaction } from "../db/queryResults.js";
import {modelDb} from "./modelControl.js";
import {resolveCatalogSelection} from "./catalogIdentity.js";
import {ENGINE_REVISION,ACADEMIC_DATASETS,academicOptions} from "./academicCatalog.js";
import {getPricingForModel} from "../db/repos/pricingRepo.js";
import {existsSync} from "node:fs";
const iso=()=>new Date().toISOString();
const parse=x=>{try{return JSON.parse(x)}catch{return null}};
export const PYTHON="/home/sirobo/benchmark/.venv-evalscope/bin/python";
let init;
export async function academicDb(){
 if(!init)init=(async()=>{const db=await modelDb();await db.query("CREATE TABLE IF NOT EXISTS modelacademicruns(id TEXT PRIMARY KEY,jobid TEXT NOT NULL,modelid TEXT NOT NULL,dataset TEXT NOT NULL,workload TEXT NOT NULL,state TEXT NOT NULL,score REAL,report TEXT,requests INTEGER NOT NULL DEFAULT 0,error TEXT,createdat TEXT NOT NULL,updatedat TEXT NOT NULL)");await db.query("CREATE INDEX IF NOT EXISTS mar_model_dataset ON modelacademicruns(modelid,dataset,updatedat)");return db})().catch(e=>{init=null;throw e});return init;
}
export function workload(options,dataset){return [ENGINE_REVISION,dataset,options.samples,options.maxOutputTokens,options.seed].join(":")}
export async function prepareAcademic(options){
 const checked=academicOptions(options),db=await modelDb();
 const rows=await resolveCatalogSelection(db,checked.modelIds);
 if(rows.length!==checked.modelIds.length||rows.some(r=>!r.enabled||r.kind!=="llm"))throw Error("Some selected models are disabled or absent");
 const prices=await Promise.all(rows.map(async r=>{const p=await getPricingForModel(r.provider,r.model).catch(()=>null);return {modelId:r.id,known:knownPrice(p),input:knownPrice(p)?Number(p.input):null,output:knownPrice(p)?Number(p.output):null}}));
 return {...checked,modelIds:rows.map(r=>r.id),prices,unknownPrices:prices.filter(p=>!p.known).length,installed:existsSync(PYTHON)};
}
export function knownPrice(p){return p?.input!=null&&p?.output!=null&&Number.isFinite(Number(p.input))&&Number.isFinite(Number(p.output))&&Number(p.input)>=0&&Number(p.output)>=0}
export async function beginAcademicRun(job,model,dataset){
 const db=await academicDb(),id=job.id+":"+model+":"+dataset,at=iso();
 const inserted=await db.query("INSERT INTO modelacademicruns(id,jobid,modelid,dataset,workload,state,createdat,updatedat) VALUES($1,$2,$3,$4,$5,'running',$6,$7) ON CONFLICT(id) DO NOTHING",[id,job.id,model,dataset,workload(job.options,dataset),at,at]);
 const row=await db.query("SELECT * FROM modelacademicruns WHERE id=$1",[id]).then(firstRow);
 return {id,created:inserted.rowCount===1,row};
}
export async function finishAcademicRun(id,{state,score=null,report=null,requests=0,error=null}){
 const db=await academicDb();
 await db.query("UPDATE modelacademicruns SET state=$1,score=$2,report=$3,requests=$4,error=$5,updatedat=$6 WHERE id=$7",[state,score,report?JSON.stringify(report):null,requests,String(error||"").replace(/(?:sk-|Bearer\s+)[\w-]{12,}/ig,"[redacted]").slice(0,400)||null,iso(),id]);
}
export async function reserveAcademic(job,model,reservedUsd,known){
 const db=await modelDb();
 return withTransaction(db, async tx=>{
  const lock=await tx.query("UPDATE modeljobs SET updatedat=$1 WHERE id=$2 AND state='running' AND leaseowner=$3",[iso(),job.id,job.leaseowner]);
  if(lock.rowCount!==1)return {ok:false,reason:"Job paused, cancelled or no longer owned"};
  const b=await tx.query("SELECT COUNT(*) AS n,COALESCE(SUM(reservedusd),0) AS usd FROM modeljobdispatches WHERE jobid=$1",[job.id]).then(firstRow);
  if(Number(b.n)>=job.options.maxRequests)return {ok:false,reason:"Request ceiling reached"};
  if(!known&&!job.options.allowUnknownPrice)return {ok:false,reason:"Unknown pricing was not authorized"};
  if(known&&(!Number.isFinite(reservedUsd)||reservedUsd<0||Number(b.usd)+reservedUsd>job.options.maxEstimatedUsd+1e-12))return {ok:false,reason:"Estimated cost ceiling reached"};
  const {randomUUID}=await import("node:crypto");
  await tx.query("INSERT INTO modeljobdispatches(id,jobid,modelid,reservedusd,estimated,createdat) VALUES($1,$2,$3,$4,$5,$6)",[randomUUID(),job.id,model,known?reservedUsd:null,known?1:0,iso()]);
  return {ok:true};
 });
}
export async function academicResults({q="",jobId=""}={}){
 const db=await academicDb(),args=[],where=[];
 if(q){where.push("LOWER(modelid) LIKE $"+(args.length+1));args.push("%"+String(q).toLowerCase().slice(0,100)+"%")}
 if(jobId){where.push("jobid=$"+(args.length+1));args.push(String(jobId).slice(0,100))}
 const rows=await db.query("SELECT * FROM modelacademicruns"+(where.length?" WHERE "+where.join(" AND "):"")+" ORDER BY createdat DESC LIMIT 1000",args).then(resultRows);
 return {datasets:ACADEMIC_DATASETS,engineRevision:ENGINE_REVISION,installed:existsSync(PYTHON),rows:rows.map(r=>({id:r.id,jobId:r.jobid,modelId:r.modelid,dataset:r.dataset,workload:r.workload,state:r.state,score:r.score==null?null:Number(r.score),requests:Number(r.requests),report:parse(r.report),error:r.error,updatedAt:r.updatedat}))};
}
