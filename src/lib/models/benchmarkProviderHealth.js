import {getProviderConnections} from "../db/repos/connectionsRepo.js";
import {modelDb} from "./modelControl.js";
// Public administrative aggregates only: never export keys, emails, account IDs,
// refresh tokens, original provider error messages or raw provider metadata.
export async function providerHealthSnapshot(){
 const db=await modelDb();
 const accounts=await getProviderConnections();
 const catalog=await db.all("SELECT provider,kind,enabled,lastseen,lasttest,testok FROM modelcatalog");
 const health=await db.all("SELECT id,state,untilms FROM modelhealth");
 const now=Date.now(),staleAfter=7*86400000;
 const providers=new Map();
 const ensure=id=>{
  if(!providers.has(id))providers.set(id,{provider:id,accounts:0,activeAccounts:0,
   rateLimitedAccounts:0,unhealthyAccounts:0,models:0,enabledModels:0,
   staleModels:0,recentModels:0,testedModels:0,failedModelTests:0,cooldownModels:0});
  return providers.get(id);
 };
 for(const a of accounts){
  const p=ensure(a.provider);p.accounts++;
  if(a.isActive)p.activeAccounts++;
  const until=Date.parse(a.rateLimitedUntil||"");
  if(Number.isFinite(until)&&until>now)p.rateLimitedAccounts++;
  if(a.testStatus==="error"||a.testStatus==="unavailable")p.unhealthyAccounts++;
 }
 for(const m of catalog){
  const p=ensure(m.provider);p.models++;
  if(m.enabled)p.enabledModels++;
  const age=Date.parse(m.lastseen||"");
  if(!Number.isFinite(age)||now-age>staleAfter)p.staleModels++;
  else p.recentModels++;
  if(m.lasttest){
   p.testedModels++;
   if(!m.testok)p.failedModelTests++;
  }
 }
 for(const h of health){
  const provider=String(h.id||"").split("/")[0],p=providers.get(provider);
  if(p&&h.state==="cooldown"&&Number(h.untilms)>now)p.cooldownModels++;
 }
 const rows=[...providers.values()].sort((a,b)=>b.models-a.models||a.provider.localeCompare(b.provider));
 return {updatedAt:new Date().toISOString(),catalogTtlDays:7,providers:rows,
  totals:{providers:rows.length,accounts:accounts.length,models:catalog.length,
   staleModels:rows.reduce((n,p)=>n+p.staleModels,0),
   limitedAccounts:rows.reduce((n,p)=>n+p.rateLimitedAccounts,0),
   cooldownModels:rows.reduce((n,p)=>n+p.cooldownModels,0)},
  note:"Provider health is a snapshot of locally observed account/catalog states, not a guaranteed real-time upstream quota balance."};
}
