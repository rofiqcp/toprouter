"use client";

import { useEffect, useState } from "react";
import { Modal, Input, Toggle, Button } from "@/shared/components";
import { normalizeKeyPolicy } from "@/lib/auth/keyPolicy.js";

const fields = [
  ["requestsPerMinute", "Requests / minute"],
  ["requestsPerDay", "Requests / day (UTC)"],
  ["maxConcurrent", "Maximum active requests"],
  ["dailyBudgetMicros", "Daily budget (USD)"],
  ["weeklyBudgetMicros", "Weekly budget (USD)"],
  ["monthlyBudgetMicros", "Monthly budget (USD)"],
  ["dailyTokenBudget", "Daily token budget"],
  ["weeklyTokenBudget", "Weekly token budget"],
  ["monthlyTokenBudget", "Monthly token budget"],
  ["reserveTokens", "Reservation per request (tokens)"],
  ["reserveMicros", "Reservation per request (USD)"],
];
const money = name => name.endsWith("Micros");
const dollars = n => (Number(n || 0)/1000000).toFixed(6);
function localDate(value) {
  if (!value) return "";
  const d = new Date(value);
  return Number.isFinite(d.getTime()) ? new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,16) : "";
}
export default function KeyPolicyModal({ apiKey, onClose, onSaved }) {
  const [name,setName]=useState(apiKey.name || "");
  const [note,setNote]=useState(apiKey.policy?.note || "");
  const [restricted,setRestricted]=useState(apiKey.policy?.restricted===true);
  const [allow,setAllow]=useState((apiKey.policy?.allow||[]).join("\n"));
  const [expiry,setExpiry]=useState(localDate(apiKey.policy?.expiresAt));
  const [values,setValues]=useState(()=>Object.fromEntries(fields.map(([name])=>{
    const n=apiKey.policy?.quota?.[name];
    return [name,n==null?"":String(money(name)?n/1000000:n)];
  })));
  const [summary,setSummary]=useState(null);
  const [error,setError]=useState("");
  const [busy,setBusy]=useState(false);
  const url="/api/keys/"+encodeURIComponent(apiKey.id);
  useEffect(()=>{
    const ac=new AbortController();
    fetch(url+"?includeUsage=1",{cache:"no-store",signal:ac.signal})
      .then(async res=>{if(res.ok)setSummary((await res.json()).usage);}).catch(()=>{});
    return ()=>ac.abort();
  },[url]);
  async function save(){
    setError("");setBusy(true);
    try{
      const quota={};
      for(const [name] of fields){
        const value=values[name].trim();
        if(!value)continue;
        if(money(name)){
          if(!/^\d+(?:\.\d{1,6})?$/.test(value))throw new Error("USD values require up to six decimal places");
          const [whole,fraction=""]=value.split(".");
          quota[name]=Number(whole)*1000000+Number(fraction.padEnd(6,"0"));
        }else{
          if(!/^\d+$/.test(value))throw new Error("Request limits must be whole numbers");
          quota[name]=Number(value);
        }
      }
      if (!name.trim()) throw new Error("Name is required");
      const policy=normalizeKeyPolicy({note,restricted,allow:allow.split("\n").map(x=>x.trim()).filter(Boolean),
        expiresAt:expiry?new Date(expiry).toISOString():null,quota});
      const res=await fetch(url,{method:"PUT",headers:{"Content-Type":"application/json"},body:JSON.stringify({name:name.trim(),policy})});
      const data=await res.json();
      if(!res.ok)throw new Error(data.error||"Failed to save policy");
      onSaved(data.key);
    }catch(e){setError(e.message);}
    finally{setBusy(false);}
  }
  return <Modal isOpen title={"Access & quota — "+apiKey.name} size="xl" onClose={onClose}>
    <div className="flex flex-col gap-4 max-h-[70vh] overflow-y-auto">
      {summary && <div className="grid grid-cols-2 gap-2 rounded-lg bg-surface-2 p-3 text-sm">
        <div>Requests today: {summary.requests}</div><div>Active: {summary.active}</div>
        <div>Charged: ${dollars(summary.chargedMicros)}</div><div>Measured: ${dollars(summary.actualMicros)}</div>
      </div>}
      {summary?.periods && <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">{Object.entries(summary.periods).map(([period,usage]) => <div key={period} className="rounded-lg bg-surface-2 p-3 text-xs"><div className="capitalize font-medium">{period}</div><div>USD {dollars(usage.chargedMicros)}</div><div>{usage.chargedTokens.toLocaleString()} tokens</div><div>Reset: {new Date(usage.resetAt).toLocaleString()}</div></div>)}</div>}
      <Input label="Key name" value={name} onChange={e=>setName(e.target.value)} maxLength={128}/>
      <Input label="Note" value={note} onChange={e=>setNote(e.target.value)} maxLength={1000}/>
      <Toggle checked={restricted} onChange={setRestricted} label="Restrict allowed targets"/>
      {restricted && <label className="flex flex-col gap-1 text-sm">Allowed targets (one per line)
        <textarea rows={4} className="rounded-lg bg-surface-2 border border-border-subtle p-2 font-mono text-xs" value={allow} onChange={e=>setAllow(e.target.value)}
          placeholder={"model:openai/gpt-4o\ncombo:MY-COMBO\nprovider:gemini"}/>
        <span className="text-xs text-text-muted">Empty list denies all targets. Use canonical provider IDs.</span>
      </label>}
      <Input type="datetime-local" label="Expires at (local time)" value={expiry} onChange={e=>setExpiry(e.target.value)}/>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        {fields.map(([name,label])=><Input key={name} label={label} type="text" inputMode={money(name)?"decimal":"numeric"} placeholder="Unlimited" value={values[name]} onChange={e=>setValues(old=>({...old,[name]:e.target.value}))}/>)}
      </div>
      <p className="text-xs text-text-muted">Each budget requires a per-request reservation of the same unit. Periods reset at UTC midnight (Monday for weekly). Ledger counts admitted requests after limits are enabled; earlier usage is not backfilled. Actual usage may exceed the reservation; unknown or failed usage retains its reservation. Limits apply to requests admitted after saving.</p>
      {error && <p role="alert" className="text-sm text-red-500">{error}</p>}
      <div className="flex gap-2"><Button fullWidth onClick={save} disabled={busy}>{busy?"Saving…":"Save policy"}</Button><Button fullWidth variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button></div>
    </div>
  </Modal>;
}
