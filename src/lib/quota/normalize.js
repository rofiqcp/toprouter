// Preserve upstream quota semantics; unknown or unavailable is not zero.
const number = value => typeof value==="number" && Number.isFinite(value) && value>=0 ? value : null;
const percent = value => value===null?null:Math.max(0,Math.min(100,value));
function resetTime(value){
  if(value==null||value==="")return null;
  const t=typeof value==="number"?(value<1e12?value*1000:value):Date.parse(value);
  return Number.isFinite(t)&&t>0?new Date(t).toISOString():null;
}
function classify(name){
  const n=name.toLowerCase();
  const hours=n.match(/(?:^|\W)(\d+)\s*h(?:ours?)?(?:$|\W)/);
  if(hours)return {window:"rolling",windowSeconds:Number(hours[1])*3600};
  if(/weekly|seven.day|7d/.test(n))return {window:"weekly",windowSeconds:null};
  if(/monthly|month/.test(n))return {window:"monthly",windowSeconds:null};
  if(/daily|24h|1d/.test(n))return {window:"daily",windowSeconds:null};
  if(/session|rolling/.test(n))return {window:"session",windowSeconds:null};
  return {window:"unknown",windowSeconds:null};
}
export function normalizeProviderQuota(provider,usage,observedAt=Date.now()){
  const windows=[];
  const quotas=usage?.quotas;
  if(quotas&&typeof quotas==="object"&&!Array.isArray(quotas)&&!usage.message){
    for(const [name,q] of Object.entries(quotas).slice(0,256)){
      if(!q||typeof q!=="object"||Array.isArray(q))continue;
      const used=number(q.used),total=number(q.total);
      const explicit=number(q.remaining);
      const remaining=explicit??(used!==null&&total!==null?Math.max(0,total-used):null);
      const unlimited=q.unlimited===true;
      const remainingPercent=unlimited?null:percent(number(q.remainingPercentage)??(remaining!==null&&total>0?remaining/total*100:null));
      const resetAt=resetTime(q.resetAt);
      const period=classify(name);
      const unit=typeof q.unit==="string"&&/^(tokens|requests|credits|usd|percent)$/i.test(q.unit)?q.unit.toLowerCase():"unknown";
      windows.push({name:name.slice(0,160),...period,unit,used,total,remaining,remainingPercent,resetAt,unlimited,
        status:unlimited?"unlimited":remainingPercent===null?"unknown":remainingPercent===0?"exhausted":"available"});
    }
  }
  return {provider,observedAt,source:windows.length?"upstream":"unavailable",windows};
}
// Only explicitly selected windows are considered for routing. In particular
// a model-scoped or balance window must never disable unrelated models.
export function quotaWindowDecision(snapshot,names,now=Date.now(),maxAgeMs=300000){
  if(!snapshot||snapshot.source!=="upstream"||!Number.isFinite(snapshot.observedAt)||now<snapshot.observedAt||now-snapshot.observedAt>maxAgeMs||!Array.isArray(names)||!names.length)return {blocked:false,remainingPercent:null};
  const windows=snapshot.windows.filter(w=>names.includes(w.name)&&!w.unlimited&&w.remainingPercent!==null&&(!w.resetAt||Date.parse(w.resetAt)>now));
  const blocked=windows.filter(w=>w.remainingPercent===0&&w.resetAt&&Date.parse(w.resetAt)>now);
  return {blocked:blocked.length>0,remainingPercent:windows.length?Math.min(...windows.map(w=>w.remainingPercent)):null,
    retryAt:blocked.length?new Date(Math.min(...blocked.map(w=>Date.parse(w.resetAt)))).toISOString():null};
}
