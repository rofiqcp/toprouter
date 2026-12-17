import { resultRows } from "../db/queryResults.js";
import {modelDb} from "./modelControl.js";
import {uniqueCatalogQuery} from "./catalogIdentity.js";
import {getModelTestState} from "../db/repos/modelTestStateRepo.js";
import {getDisabledModels} from "../db/repos/disabledModelsRepo.js";
import {AI_PROVIDERS} from "@/shared/constants/providers.js";
import {getModelType} from "open-sse/config/providerModels.js";
import {sortModelIdsByTestResult} from "@/shared/utils/modelTestResult.js";
const parse=v=>{try{return typeof v==="string"?JSON.parse(v):v||{}}catch{return {}}};
const norm=v=>String(v||"").toLowerCase();
const textModel=(row,id)=> {
 const kind=getModelType(id,row.model);
 return (!kind||["llm","chat","text","completion"].includes(kind))&&
 !/(?:^|[\/._-])(?:embed(?:ding|dings)?|rerank(?:er)?|whisper|tts|stt|text-to-image|image-gen|video-gen|content-safety|gpt-image|flux)(?:$|[\/._:-])/i.test(row.model);
};
export async function benchmarkPicker({provider="",q="",offset=0,limit=50}={}){
 const db=await modelDb(),projection=await uniqueCatalogQuery();
 const [connections,nodes,catalog,disabled]=await Promise.all([
  db.query("SELECT DISTINCT provider FROM providerconnections WHERE isactive=1").then(resultRows),
  db.query("SELECT id,name,data FROM providernodes").then(resultRows),
  db.query(projection.sql+"SELECT canonicalprovider AS provider,COUNT(*) AS n FROM unique_catalog WHERE enabled=1 AND kind='llm' GROUP BY canonicalprovider",projection.params).then(resultRows),
  getDisabledModels()
 ]);
 const active=new Set(connections.map(c=>c.provider));
 for(const entry of Object.values(AI_PROVIDERS))if(entry.noAuth&&!entry.hidden)active.add(entry.id);
 const available=new Set(catalog.map(r=>norm(r.provider)));
 const groups=[];
 for(const id of active){
  const node=nodes.find(n=>n.id===id),entry=AI_PROVIDERS[id];
  const alias=node?String(parse(node.data).prefix||id):String(entry?.alias||id);
  const canonical=projection.aliases.get(id)?.canonical||id;
  if(!available.has(norm(canonical)))continue;
  if(groups.some(g=>g.canonical===canonical))continue;
  groups.push({id,name:node?.name||entry?.name||entry?.displayName||id,alias,canonical,stateKey:node?id:alias});
 }
 groups.sort((a,b)=>a.name.localeCompare(b.name)||a.id.localeCompare(b.id));
 const providers=groups.map(({id,name,alias})=>({id,name,alias}));
 if(!provider)return {providers,models:[],total:0};
 const group=groups.find(x=>x.id===provider);
 if(!group)return {providers,models:[],total:0};
 const [rows,state]=await Promise.all([
  db.query(projection.sql+"SELECT * FROM unique_catalog WHERE enabled=1 AND kind='llm' AND canonicalprovider=$4",[...projection.params,group.canonical]).then(resultRows),
  getModelTestState(group.stateKey)
 ]);
 const denied=new Set([...(disabled[group.stateKey]||[]),...(disabled[group.id]||[]),...(disabled[group.alias]||[])]);
 const byModel=new Map();
 // Rows already use the canonical catalog projection; preserve stored IDs.
 for(const row of rows){
  if(denied.has(row.model)||denied.has(row.id)||!textModel(row,group.id)||byModel.has(row.model))continue;
  byModel.set(row.model,row);
 }
 const lookup={},stateOrder=new Map(state.order.map((x,i)=>[x,i]));
 const enriched=[...byModel.values()].map(row=>{
  const saved=state.results[row.model];
  const savedAt=saved?.testedAt||state.updatedAt||state.summary?.testedAt||null;
  const useSaved=!!saved&&(!row.lasttest||!savedAt||Date.parse(savedAt)>=Date.parse(row.lasttest));
  const latest=useSaved?{ok:saved.ok===true,latencyMs:saved.latencyMs,status:saved.status,classification:saved.classification,testedAt:savedAt}:
   row.lasttest?{ok:!!row.testok,latencyMs:row.latencyms,status:null,classification:null,testedAt:row.lasttest}:null;
  if(latest)lookup[row.model]=latest;
  return {...row,latestTest:latest};
 });
 enriched.sort((a,b)=>(stateOrder.get(a.model)??1e9)-(stateOrder.get(b.model)??1e9)||a.model.localeCompare(b.model));
 const ordered=sortModelIdsByTestResult(enriched.map(x=>x.model),lookup);
 const rank=new Map(ordered.map((id,i)=>[id,i]));
 const query=norm(q).trim().slice(0,120);
 const filtered=enriched.filter(x=>!query||norm(x.id+" "+x.name+" "+x.model).includes(query)).sort((a,b)=>rank.get(a.model)-rank.get(b.model));
 offset=Math.max(0,Math.trunc(Number(offset)||0));limit=Math.min(250,Math.max(1,Math.trunc(Number(limit)||50)));
 return {providers,models:filtered.slice(offset,offset+limit),total:filtered.length,offset,limit,lastProviderTest:state.updatedAt};
}
