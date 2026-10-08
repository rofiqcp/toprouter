"use client";
import {useCallback,useEffect,useState} from "react";
const profiles=[["streaming","Streaming (TTFT/TPS)"],["latency","Latency / non-stream"],["stability","Stability"],["quality","JSON conformance"]];
const order=[["balanced","Balanced"],["fastest","Fastest"],["reliable","Most reliable"],["cheapest","Cheapest"],["latency","P95 latency"],["tps","Output TPS"]];
const fmt=(value,unit="")=>typeof value==="number"&&Number.isFinite(value)?value.toLocaleString(undefined,{maximumFractionDigits:3})+unit:"—";
export default function BenchmarkLeaderboard(){
 const [profile,setProfile]=useState("streaming"),[sort,setSort]=useState("balanced"),[ranked,setRanked]=useState(false);
 const [rows,setRows]=useState([]),[total,setTotal]=useState(0),[q,setQ]=useState(""),[offset,setOffset]=useState(0);
 const [error,setError]=useState(""),[selected,setSelected]=useState(null),[samples,setSamples]=useState([]);
 const refresh=useCallback(async()=>{
  try{
   const params=new URLSearchParams({profile,sort,ranked:String(ranked),q,offset:String(offset),limit:"100"});
   const response=await fetch("/api/benchmark/leaderboard?"+params,{cache:"no-store"});
   if(!response.ok)throw Error("Benchmark leaderboard not accessible");
   const d=await response.json();setRows(d.rows||[]);setTotal(d.total||0);setError("");
  }catch(e){setError(e.message)}
 },[profile,sort,ranked,q,offset]);
 useEffect(()=>{queueMicrotask(refresh);const t=setInterval(refresh,10000);return()=>clearInterval(t)},[refresh]);
 const inspect=async x=>{
  setSelected(x);setSamples([]);
  try{
   const result=await fetch("/api/benchmark/runs?id="+encodeURIComponent(x.runId));
   if(result.ok)setSamples((await result.json()).result?.samples||[]);
  }catch{}
 };
 const exportCSV=()=>{
  const p=new URLSearchParams({profile,sort,ranked:String(ranked),q,offset:"0",limit:"250",format:"csv"});
  window.location.assign("/api/benchmark/leaderboard?"+p);
 };
 return <section className="rounded-xl border border-border bg-card p-3 sm:p-4 space-y-4" aria-label="Benchmark Leaderboard">
  <div className="flex flex-wrap items-start justify-between gap-2">
   <div><h2 className="font-semibold">Benchmark Leaderboard</h2>
    <p className="text-xs text-text-muted">Scores require 20 comparable samples, ≥15 successful results and complete metrics. No sample = Unranked, not 0 points.</p>
   </div><button type="button" onClick={exportCSV} className="rounded border border-border px-3 py-2 text-xs">Export CSV</button>
  </div>
  <div className="flex flex-wrap items-center gap-2">
   <select aria-label="Benchmark profile" value={profile} onChange={e=>{setProfile(e.target.value);setOffset(0);setSelected(null)}} className="rounded border border-border bg-card p-2 text-xs">
    {profiles.map(([id,name])=><option key={id} value={id}>{name}</option>)}
   </select>
   <select aria-label="Benchmark score sort" value={sort} onChange={e=>{setSort(e.target.value);setOffset(0)}} className="rounded border border-border bg-card p-2 text-xs">
    {order.map(([id,name])=><option value={id} key={id}>{name}</option>)}
   </select>
   <input aria-label="Search benchmark models" placeholder="Model / provider..." value={q} onChange={e=>{setQ(e.target.value);setOffset(0)}} className="min-w-0 rounded border border-border bg-transparent p-2 text-xs"/>
   <label className="flex items-center gap-1.5 text-xs"><input type="checkbox" checked={ranked} onChange={e=>{setRanked(e.target.checked);setOffset(0)}}/>Ranked only</label>
   <button onClick={refresh} className="rounded border border-border p-2 text-xs">Refresh</button>
  </div>
  {error&&<p role="alert" className="text-xs text-red-500">{error}</p>}
  <div className="w-full overflow-x-auto"><table className="w-full min-w-[920px] text-left text-xs">
   <thead><tr className="border-b border-border text-text-muted">
    {["Model","Score","Status","Samples","Success","TTFT P50","Output TPS","P95 E2E","Est. cost USD","Updated","Details"].map(name=><th key={name} className="whitespace-nowrap px-2 py-3">{name}</th>)}
   </tr></thead>
   <tbody>{rows.map(x=><tr key={x.modelId} className="border-b border-border/50 hover:bg-sidebar">
    <td className="max-w-[240px] break-all px-2 py-3 font-mono">{x.modelId}</td>
    <td className="px-2 py-3 font-semibold">{x.score===null?"N/A":fmt(x.score)+"/100"}</td>
    <td className="px-2 py-3">{x.scoreStatus==="ranked"?"Ranked":x.confidence==="provisional"?"Provisional":"Unranked"}</td>
    <td className="px-2 py-3">{x.attempts}</td><td className="px-2 py-3">{fmt(x.successRate==null?null:x.successRate*100,"%")}</td>
    <td className="px-2 py-3">{fmt(x.ttftP50Ms," ms")}</td>
    <td className="px-2 py-3">{fmt(x.outputTps)}</td>
    <td className="px-2 py-3">{fmt(x.latencyP95Ms," ms")}</td>
    <td className="px-2 py-3">{fmt(x.estimatedCostUsd)}</td>
    <td className="px-2 py-3">{x.updatedAt?.slice(0,10)}</td>
    <td className="px-2 py-3"><button onClick={()=>inspect(x)} className="underline">Inspect</button></td>
   </tr>)}</tbody>
  </table>{rows.length===0&&<p className="p-5 text-center text-xs text-text-muted">No benchmark samples yet. Run a bounded Benchmark All job to create measurements.</p>}</div>
  <div className="flex justify-between text-xs text-text-muted"><span>{total?offset+1:0}–{Math.min(total,offset+rows.length)} / {total}</span>
   <div className="flex gap-4"><button disabled={offset===0} onClick={()=>setOffset(Math.max(0,offset-100))}>Previous</button>
    <button disabled={offset+100>=total} onClick={()=>setOffset(offset+100)}>Next</button></div>
  </div>
  {selected&&<section className="rounded-lg border border-border p-3 space-y-2">
   <div className="flex items-center justify-between gap-2"><h3 className="text-sm font-semibold break-all">Benchmark details: {selected.modelId}</h3>
    <button aria-label="Close benchmark details" onClick={()=>setSelected(null)}>✕</button></div>
   <p className="text-xs text-text-muted">Version {selected.version} · Profile {selected.profile} · Confidence {selected.confidence}. Scores are endpoint performance measures, not general model intelligence.</p>
   <p className="text-xs">Errors: {JSON.stringify(selected.errors||{})} · TTFT P95: {fmt(selected.ttftP95Ms," ms")} · TPOT: {fmt(selected.tpotMs," ms")} · P99: {fmt(selected.latencyP99Ms," ms")}</p>
   <p className="text-xs">Quality JSON conformance: {fmt(selected.qualityAccuracy==null?null:selected.qualityAccuracy*100,"%")} · Cost/token may be unavailable if usage/pricing is missing.</p>
   <p className="text-xs text-text-muted">Sample records: {samples.length}; no raw prompts, response bodies or credentials stored.</p>
  </section>}
 </section>;
}
