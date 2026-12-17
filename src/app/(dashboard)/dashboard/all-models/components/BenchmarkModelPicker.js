"use client";
import {useEffect,useState} from "react";
const MAX=40;
const fmt=v=>v==null?"—":(v/1000).toFixed(3)+" s";
export default function BenchmarkModelPicker({selected,onChange}){
 const [provider,setProvider]=useState(""),[providers,setProviders]=useState([]),[q,setQ]=useState(""),[offset,setOffset]=useState(0),[rows,setRows]=useState([]),[total,setTotal]=useState(0),[loading,setLoading]=useState(true),[error,setError]=useState(""),[refresh,setRefresh]=useState(0);
 useEffect(()=>{
  let active=true;const ctl=new AbortController();setLoading(true);setError("");
  const timer=setTimeout(async()=>{try{
   const params=new URLSearchParams({view:"benchmark-picker",provider,q,limit:"50",offset:String(offset)});
   const r=await fetch("/api/all-models?"+params,{cache:"no-store",signal:ctl.signal});
   if(!r.ok)throw Error("Unable to load provider models");
   const d=await r.json();if(active){setProviders(d.providers||[]);setRows(d.models||[]);setTotal(d.total||0);}
  }catch(e){if(active&&!ctl.signal.aborted){setError(e.message);setRows([]);setTotal(0)}}finally{if(active)setLoading(false)}},180);
  return()=>{active=false;clearTimeout(timer);ctl.abort()};
 },[provider,q,offset,refresh]);
 const picked=new Set(selected),toggle=id=>onChange(picked.has(id)?selected.filter(x=>x!==id):selected.length<MAX?[...selected,id]:selected);
 return <div className="rounded-lg border border-border p-3 space-y-3">
  <div className="flex flex-wrap items-center justify-between gap-2"><strong className="text-sm">1. Choose models</strong><span className="text-xs text-text-muted">{selected.length}/{MAX} selected{provider?" · "+total+" matching models":""}</span></div>
  <div className="grid grid-cols-1 sm:grid-cols-[minmax(180px,1fr)_2fr_auto] gap-2 items-end">
   <label className="text-xs font-medium">Provider<select aria-label="Benchmark provider" value={provider} onChange={e=>{setProvider(e.target.value);setQ("");setOffset(0);setRows([]);setTotal(0)}} className="mt-1 w-full rounded-lg border border-border bg-card px-3 py-2 text-sm"><option value="">Select a provider…</option>{providers.map(p=><option key={p.id} value={p.id}>{p.name}{p.alias!==p.name?" ("+p.alias+")":""}</option>)}</select></label>
   <label className="text-xs font-medium">Find model<input disabled={!provider} aria-label="Search models for benchmark" placeholder="Search model name…" value={q} onChange={e=>{setQ(e.target.value);setOffset(0)}} className="mt-1 w-full rounded-lg border border-border bg-transparent px-3 py-2 text-sm disabled:opacity-40"/></label>
   <button type="button" onClick={()=>setRefresh(x=>x+1)} disabled={loading} className="rounded-lg border border-border px-3 py-2 text-xs">Refresh</button>
  </div>
  {error&&<p role="alert" className="text-xs text-red-500">{error}</p>}
  <div className="flex flex-wrap gap-3 text-xs"><button type="button" disabled={loading||!provider||selected.length===MAX||!rows.length} onClick={()=>onChange([...new Set([...selected,...rows.map(m=>m.id)])].slice(0,MAX))} className="text-primary disabled:opacity-40">Select visible (up to {MAX})</button><button type="button" onClick={()=>onChange([])} disabled={!selected.length} className="text-text-muted disabled:opacity-40">Clear selection</button></div>
  {selected.length>0&&<div className="flex flex-wrap gap-1.5 max-h-32 overflow-auto">{selected.map(id=><button key={id} type="button" onClick={()=>toggle(id)} className="rounded-md border border-primary/40 bg-primary/10 px-2 py-1 text-xs break-all" aria-label={"Remove "+id}>{id} ×</button>)}</div>}
  {!provider?<p className="rounded-lg border border-dashed border-border p-4 text-center text-xs text-text-muted">{loading?"Loading configured providers…":"Choose a provider to view its enabled text models."}</p>:<>
   <p className="text-xs text-text-muted">Latest saved provider tests · successful fastest first, failed next, untested last.</p>
   <div className="max-h-80 overflow-y-auto border border-border rounded-lg" aria-busy={loading}>
    {loading?<p className="p-4 text-xs text-text-muted">Loading models…</p>:!rows.length?<p className="p-4 text-xs text-text-muted">No matching enabled text models.</p>:rows.map(m=>{const t=m.latestTest;return <label key={m.id} className="flex cursor-pointer items-center gap-3 border-b border-border/40 px-3 py-2.5 hover:bg-sidebar"><input type="checkbox" checked={picked.has(m.id)} disabled={!picked.has(m.id)&&selected.length>=MAX} onChange={()=>toggle(m.id)}/><span className="min-w-0 flex-1"><span className="block text-sm font-medium break-all">{m.model}</span><span className="block text-[11px] text-text-muted break-all">{m.id}</span></span><span className="shrink-0 text-right"><span className={"block text-xs font-medium "+(!t?"text-text-muted":t.ok?"text-green-500":"text-red-400")}>{!t?"Not tested":t.ok?"Callable":"Failed"}{t?.status?" · HTTP "+t.status:""}</span><span className="block text-xs tabular-nums">{fmt(t?.latencyMs)}</span>{t?.testedAt&&<span className="block text-[10px] text-text-muted">{new Date(t.testedAt).toLocaleString()}</span>}</span></label>})}
   </div>
   <div className="flex items-center justify-between text-xs text-text-muted"><span>{total?offset+1:0}–{Math.min(offset+rows.length,total)} of {total}</span><div className="flex gap-4"><button type="button" disabled={!offset||loading} onClick={()=>setOffset(x=>Math.max(0,x-50))}>Previous</button><button type="button" disabled={offset+50>=total||loading} onClick={()=>setOffset(x=>x+50)}>Next</button></div></div>
  </>}
 </div>
}
