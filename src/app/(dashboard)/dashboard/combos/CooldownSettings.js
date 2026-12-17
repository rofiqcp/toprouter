"use client";
import {useState,useRef,useEffect,useCallback} from "react";
export default function CooldownSettings(){
 const [policy,setPolicy]=useState({enabled:false,durationSeconds:30,threshold:2});
 const [health,setHealth]=useState([]);
 const [busy,setBusy]=useState(false);
 const [message,setMessage]=useState("");
 const [tick,setTick]=useState(Date.now);
 const [loaded,setLoaded]=useState(false);
 const dirty=useRef(false), pending=useRef(false), revision=useRef(0);
 function edit(next){dirty.current=true;revision.current++;setPolicy(next);setMessage("");}
 const reload=useCallback(async()=>{
  if(document.hidden || pending.current)return;
  pending.current=true;
  const version=revision.current;
  try{
   const r=await fetch("/api/model-health",{cache:"no-store",signal:AbortSignal.timeout(10000)});
   if(!r.ok)throw Error();
   const d=await r.json();
   if(!dirty.current && version===revision.current)setPolicy(d.policy);
   setLoaded(true);setTick(Date.now());setHealth(d.health||[]);
  }catch{setMessage("Health refresh failed. Retrying automatically.");}
  finally{pending.current=false;}
 },[]);
 useEffect(()=>{
  queueMicrotask(reload);
  const polling=setInterval(reload,12000);
  document.addEventListener("visibilitychange",reload);
  return()=>{clearInterval(polling);document.removeEventListener("visibilitychange",reload)};
 },[reload]);
 const cooling=health.some(x=>x.state==="cooldown" && Number(x.untilms)>tick);
 useEffect(()=>{
  if(!cooling)return;
  const timer=setInterval(()=>{if(!document.hidden)setTick(Date.now())},1000);
  return()=>clearInterval(timer);
 },[cooling]);
 async function save(){
  const version=++revision.current;dirty.current=true;setBusy(true);setMessage("");
  try{const r=await fetch("/api/model-health",{method:"POST",headers:{"Content-Type":"application/json"},
    body:JSON.stringify({action:"settings",policy})});
    if(!r.ok)throw Error("Cannot save cooldown configuration");
    const result=await r.json();if(version===revision.current){revision.current++;dirty.current=false;setPolicy(result.policy);setMessage("Settings saved");}
  }catch(e){setMessage(e.message)}finally{setBusy(false)}
 }
 async function reset(model){
  if(!window.confirm("Reset cooldown for "+model+"?"))return;
  await fetch("/api/model-health",{method:"POST",headers:{"Content-Type":"application/json"},
   body:JSON.stringify({action:"reset",model})});reload();
 }
 const active=health.filter(x=>x.state==="cooldown"&&Number(x.untilms)>tick);
 return <section className="rounded-xl border border-border bg-card p-4 space-y-4" aria-label="Model Failure Protection">
  <div className="flex flex-wrap items-center justify-between gap-3"><div>
    <h2 className="text-base font-semibold text-text-main">Model Failure Protection</h2>
    <p className="text-xs text-text-muted">Shared automatic model cooldown across all Combos; independent of permanent manual disable.</p>
  </div><span className="text-xs text-text-muted">{active.length} cooling down</span></div>
  <fieldset disabled={!loaded || busy} className="grid grid-cols-1 gap-3 sm:grid-cols-4 sm:items-end">
   <label className="flex gap-2 items-center text-sm"><input type="checkbox" checked={policy.enabled}
    onChange={e=>edit({...policy,enabled:e.target.checked})}/> Enable auto-cooldown</label>
   <label className="text-xs text-text-muted">Timer (seconds, 5–3600)
    <input type="number" min="5" max="3600" value={policy.durationSeconds} onChange={e=>edit({...policy,durationSeconds:e.target.value})}
     className="mt-1 w-full rounded-lg border border-border bg-transparent p-2 text-sm text-text-main"/></label>
   <label className="text-xs text-text-muted">Consecutive failures
    <select className="mt-1 w-full rounded-lg border border-border bg-transparent p-2 text-sm text-text-main" value={policy.threshold}
    onChange={e=>edit({...policy,threshold:Number(e.target.value)})}>
     {[1,2,3,4,5].map(n=><option value={n} key={n}>{n}</option>)}
    </select></label>
   <button type="button" onClick={save} disabled={busy} className="rounded-lg bg-primary px-4 py-2 text-sm font-medium text-white disabled:opacity-40">
    {busy?"Saving...":"Save Cooldown"}</button>
  </fieldset>
  {message&&<p role="status" className="text-xs text-text-muted">{message}</p>}
  {health.length>0&&<div className="space-y-2 border-t border-border pt-3">
    <p className="text-xs text-text-muted">Recent model health</p>
    {health.slice(0,12).map(x=><div key={x.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-sidebar/40 px-3 py-2 text-xs">
      <code className="break-all text-text-main">{x.id}</code>
      <div className="flex gap-2 items-center">
       <span>{x.state==="cooldown"&&Number(x.untilms)>tick?Math.ceil((Number(x.untilms)-tick)/1000)+"s cooldown":x.state}</span>
       <button className="rounded border border-border px-2 py-1" onClick={()=>reset(x.id)}>Reset</button>
      </div>
    </div>)}
  </div>}
 </section>
}
