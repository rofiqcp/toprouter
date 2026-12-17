"use client";
import {useCallback,useEffect,useState} from "react";
const profiles=[["suite","Quality screening (20 tasks)"],["streaming","Streaming (TTFT/TPS)"],["latency","Latency / non-stream"],["stability","Stability"],["quality","Objective tasks"],["tool","Tool calling"]];
const order=[["balanced","Balanced"],["fastest","Fastest"],["reliable","Most reliable"],["cheapest","Cheapest"],["latency","P95 latency"],["tps","Output TPS"],["quality","Functional conformance"]];
const fmt=(value,unit="")=>typeof value==="number"&&Number.isFinite(value)?value.toLocaleString(undefined,{maximumFractionDigits:3})+unit:"—";
export default function BenchmarkLeaderboard({initialProfile="streaming"}){
 const [profile,setProfile]=useState(initialProfile),[sort,setSort]=useState("balanced"),[ranked,setRanked]=useState(false);
 const [concurrency,setConcurrency]=useState(1),[outputCap,setOutputCap]=useState(initialProfile==="suite"?256:128),[protocol,setProtocol]=useState("chat");
 const [contract,setContract]=useState(null),[canary,setCanary]=useState(null);
 const [rows,setRows]=useState([]),[total,setTotal]=useState(0),[q,setQ]=useState(""),[offset,setOffset]=useState(0);
 const [error,setError]=useState(""),[selected,setSelected]=useState(null),[samples,setSamples]=useState([]);
 const refresh=useCallback(async()=>{
  try{
   const params=new URLSearchParams({profile,sort,ranked:String(ranked),q,offset:String(offset),limit:"100",
    concurrency:String(concurrency),maxOutputTokens:String(outputCap),protocol});
   const response=await fetch("/api/benchmark/leaderboard?"+params,{cache:"no-store"});
   if(!response.ok)throw Error("Benchmark leaderboard not accessible");
   const d=await response.json();setRows(d.rows||[]);setTotal(d.total||0);setError("");
  }catch(e){setError(e.message)}
 },[profile,sort,ranked,q,offset,concurrency,outputCap,protocol]);
 useEffect(()=>{queueMicrotask(refresh);const t=setInterval(refresh,10000);return()=>clearInterval(t)},[refresh]);
 const inspect=async x=>{
  setSelected(x);setSamples([]);
  try{
   const result=await fetch("/api/benchmark/runs?id="+encodeURIComponent(x.runId));
   if(result.ok)setSamples((await result.json()).result?.samples||[]);
  }catch{}
 };
 const exportCSV=()=>{
  const p=new URLSearchParams({profile,sort,ranked:String(ranked),q,offset:"0",limit:"250",format:"csv",
    concurrency:String(concurrency),maxOutputTokens:String(outputCap),protocol});
  window.location.assign("/api/benchmark/leaderboard?"+p);
 };
 return <section className="rounded-xl border border-border bg-card p-3 sm:p-4 space-y-4" aria-label="Benchmark Leaderboard">
  <div className="flex flex-wrap items-start justify-between gap-2">
   <div><h2 className="font-semibold">Benchmark Leaderboard</h2>
    <p className="text-xs text-text-muted">Scores require 20 comparable samples, ≥15 successful results and complete metrics. No sample = Unranked, not 0 points. Accuracy is the fraction of all attempted tasks passed; screening is not a published benchmark.</p>
   </div><button type="button" onClick={exportCSV} className="rounded border border-border px-3 py-2 text-xs">Export CSV</button>
  </div>
  <div className="flex flex-wrap items-center gap-2">
   <select aria-label="Benchmark profile" value={profile} onChange={e=>{const profile=e.target.value;setProfile(profile);
     setOutputCap(({latency:64,streaming:128,stability:64,quality:96,tool:96,suite:256})[profile]||128);
     if(profile!=="stability")setConcurrency(1);setOffset(0);setSelected(null)}} className="rounded border border-border bg-card p-2 text-xs">
    {profiles.map(([id,name])=><option key={id} value={id}>{name}</option>)}
   </select>
   <select aria-label="Benchmark score sort" value={sort} onChange={e=>{setSort(e.target.value);setOffset(0)}} className="rounded border border-border bg-card p-2 text-xs">
    {order.map(([id,name])=><option value={id} key={id}>{name}</option>)}
   </select>
   <select aria-label="Leaderboard protocol" value={protocol} onChange={e=>{setProtocol(e.target.value);setOffset(0)}}
     className="rounded border border-border bg-card p-2 text-xs">
    <option value="chat">OpenAI Chat</option><option value="responses">OpenAI Responses</option><option value="anthropic">Anthropic Messages</option><option value="gemini">Gemini Content</option>
   </select>
   <select aria-label="Leaderboard concurrency" value={concurrency} onChange={e=>{setConcurrency(Number(e.target.value));setOffset(0)}}
     className="rounded border border-border bg-card p-2 text-xs">
    <option value={1}>Concurrency 1</option><option value={2}>Concurrency 2</option><option value={4}>Concurrency 4</option>
   </select>
   <label className="text-xs">Output cap
    <input aria-label="Leaderboard output cap" type="number" min="16" max="256" value={outputCap}
     onChange={e=>{setOutputCap(Math.max(16,Math.min(256,Number(e.target.value)||128)));setOffset(0)}}
     className="ml-1 w-20 rounded border border-border bg-transparent p-2"/>
   </label>
   <input aria-label="Search benchmark models" placeholder="Model / provider..." value={q} onChange={e=>{setQ(e.target.value);setOffset(0)}} className="min-w-0 rounded border border-border bg-transparent p-2 text-xs"/>
   <label className="flex items-center gap-1.5 text-xs"><input type="checkbox" checked={ranked} onChange={e=>{setRanked(e.target.checked);setOffset(0)}}/>Ranked only</label>
   <button onClick={refresh} className="rounded border border-border p-2 text-xs">Refresh</button>
  </div>
  <div className="flex flex-wrap items-center gap-2">
   <button type="button" className="rounded border border-border px-3 py-2 text-xs"
    onClick={async()=>{try{const r=await fetch("/api/benchmark/conformance",{cache:"no-store"});
      if(!r.ok)throw Error("Synthetic protocol fixture tests unavailable");setContract(await r.json())}catch(e){setError(e.message)}}}>
    Check Protocol Fixtures
   </button>
   {contract&&<span className="text-xs text-text-muted">
     Synthetic fixtures {contract.passed}/{contract.total} · Not a live provider test
    </span>}
   <button type="button" className="rounded border border-border px-3 py-2 text-xs"
    onClick={async()=>{try{const r=await fetch("/api/benchmark/canary",{cache:"no-store"});
      if(!r.ok)throw Error("Canary guard unavailable");setCanary(await r.json())}catch(e){setError(e.message)}}}>
     Canary Safety
   </button>
   {canary&&<span className="text-xs text-text-muted">
     Smart {canary.smartRouting} · Benchmark {canary.benchmarkRouting} · Canary {canary.configuredPercent}% ·
     {canary.guard?.suspended?" AUTO-HALTED ("+canary.guard.reason+")":" Guard healthy"}
    </span>}
  </div>
  {error&&<p role="alert" className="text-xs text-red-500">{error}</p>}
  <div className="w-full overflow-x-auto"><table className="w-full min-w-[920px] text-left text-xs">
   <thead><tr className="border-b border-border text-text-muted">
    {["Model","Score","Status","Samples","Success","Accuracy","TTFT P50","Output TPS","P95 E2E","Est. cost USD","Updated","Details"].map(name=><th key={name} className="whitespace-nowrap px-2 py-3">{name}</th>)}
   </tr></thead>
   <tbody>{rows.map(x=><tr key={x.modelId} className="border-b border-border/50 hover:bg-sidebar">
    <td className="max-w-[240px] break-all px-2 py-3 font-mono">{x.modelId}</td>
    <td className="px-2 py-3 font-semibold">{x.score===null?"N/A":fmt(x.score)+"/100"}</td>
    <td className="px-2 py-3">{x.scoreStatus==="ranked"?"Ranked":x.confidence==="provisional"?"Provisional":"Unranked"}</td>
    <td className="px-2 py-3">{x.attempts}</td><td className="px-2 py-3">{fmt(x.successRate==null?null:x.successRate*100,"%")}</td>
    <td className="px-2 py-3">{fmt(x.qualityAccuracy==null?null:x.qualityAccuracy*100,"%")}</td>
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
   {selected.categories&&<div className="grid grid-cols-2 sm:grid-cols-5 gap-2">{Object.entries(selected.categories).map(([category,value])=><div key={category} className="rounded border border-border p-2"><p className="capitalize text-xs text-text-muted">{category}</p><p className="font-semibold">{value.passed}/{value.attempts}</p></div>)}</div>}
   <p className="text-xs">Functional task conformance: {fmt(selected.qualityAccuracy==null?null:selected.qualityAccuracy*100,"%")} · Cost/token may be unavailable if usage/pricing is missing.</p>
   <p className="text-xs">Chunk ITL P50: {fmt(selected.itlChunkP50Ms," ms")} ·
     Goodput: {fmt(selected.goodputRps," req/s")} / {fmt(selected.goodputOutputTokensPerSec," tokens/s")} ·
     Completed batches: {selected.measuredBatchCount||0} · Score delta: {fmt(selected.scoreDelta)}</p>
   <p className="text-xs text-text-muted">Workload: {selected.workloadKey} · Sample records: {samples.length}; no raw prompts, response bodies or credentials stored.</p>
  </section>}
 </section>;
}
