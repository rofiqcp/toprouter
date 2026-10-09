"use client";
import {useCallback,useEffect,useRef,useState} from "react";
import BenchmarkLeaderboard from "./components/BenchmarkLeaderboard";
export default function AllModelsPage(){
 const [models,setModels]=useState([]),[total,setTotal]=useState(0);
 const [jobs,setJobs]=useState([]),[query,setQuery]=useState("");
 const [expandedJob,setExpandedJob]=useState(null),[jobDetails,setJobDetails]=useState(null);
 const [offset,setOffset]=useState(0),[busy,setBusy]=useState(""),[error,setError]=useState("");
 const [sort,setSort]=useState("provider"),[maxModels,setMaxModels]=useState(100);
 const [testMaxRequests,setTestMaxRequests]=useState(100),[testMaxUsd,setTestMaxUsd]=useState(1);
 const [testMaxOutput,setTestMaxOutput]=useState(256),[testUnknownPrice,setTestUnknownPrice]=useState(false);
 const [benchProfile,setBenchProfile]=useState("streaming"),[benchRepeats,setBenchRepeats]=useState(5);
 const [benchModels,setBenchModels]=useState(1),[benchMaxOutput,setBenchMaxOutput]=useState(128);
 const [benchConcurrency,setBenchConcurrency]=useState(1),[benchSelected,setBenchSelected]=useState("");
 const [benchProtocol,setBenchProtocol]=useState("chat");
 const [maintenance,setMaintenance]=useState(null),[providerHealth,setProviderHealth]=useState(null);
 const [benchMaxRequests,setBenchMaxRequests]=useState(20),[benchMaxUsd,setBenchMaxUsd]=useState(3);
 const [preflight,setPreflight]=useState(null);
 const preflightKey=JSON.stringify({benchProfile,benchRepeats,benchModels,benchMaxOutput,benchProtocol,benchConcurrency,benchSelected,benchMaxRequests,benchMaxUsd});
 const validPreflight=preflight?.key===preflightKey?preflight.data:null;
 const activeRequest=useRef(null);
 const load=useCallback(async()=>{
  if(typeof document!=="undefined"&&document.hidden)return;
  activeRequest.current?.abort();
  const controller=new AbortController();
  activeRequest.current=controller;
  try{
   const params=new URLSearchParams({q:query,sort,limit:"100",offset:String(offset)});
   const [m,j]=await Promise.all([
     fetch("/api/all-models?"+params,{cache:"no-store",signal:controller.signal}),
     fetch("/api/model-jobs",{cache:"no-store",signal:controller.signal})]);
   if(!m.ok||!j.ok)throw Error("Cannot load catalog and job status");
   const md=await m.json(),jd=await j.json();
   if(controller.signal.aborted)return;
   setModels(md.models||[]);setTotal(md.total||0);setJobs(jd.jobs||[]);
  }catch(e){if(e.name!=="AbortError"&&!controller.signal.aborted)setError(e.message)}},[query,offset,sort]);
 useEffect(()=>{
  queueMicrotask(load);
  const t=setInterval(load,3500);
  const visibility=()=>{if(!document.hidden)load();};
  document.addEventListener("visibilitychange",visibility);
  return()=>{clearInterval(t);document.removeEventListener("visibilitychange",visibility);activeRequest.current?.abort()};
 },[load]);
 useEffect(()=>{let live=true;
  Promise.all([
   fetch("/api/benchmark/maintenance",{cache:"no-store"}).then(r=>r.ok?r.json():null),
   fetch("/api/benchmark/health",{cache:"no-store"}).then(r=>r.ok?r.json():null)
  ]).then(([m,h])=>{if(live){setMaintenance(m);setProviderHealth(h)}}).catch(()=>{});
  return()=>{live=false};
 },[]);
 async function saveMaintenance(){
  if(!maintenance)return;
  const intervalHours=Number(maintenance.intervalHours),enabled=maintenance.enabled===true;
  if(enabled&&!window.confirm("Enable scheduled provider catalog discovery every "+intervalHours+" hours? No AI inference, but provider list APIs may have limits."))return;
  try{
   const r=await fetch("/api/benchmark/maintenance",{method:"POST",headers:{"Content-Type":"application/json"},
    body:JSON.stringify({enabled,intervalHours})});
   const data=await r.json();
   if(!r.ok)throw Error(data.error||"Unable to save schedule");
   setMaintenance(data);
  }catch(e){setError(e.message)}
 }
 async function action(type){
  const messages={
   "import-all":"Import catalog metadata from EVERY active provider account? Results stay in the database across page reloads. No paid inference is sent. Continue?",
   "test-all":"Test up to "+maxModels+" text models, at most "+testMaxRequests+" dispatched requests and "+testMaxOutput+" output tokens per request? Estimated USD ceiling: "+testMaxUsd+". "+(testUnknownPrice?"WARNING: unknown-price models may incur additional uncapped real charges.":"Unknown-price models will NOT be dispatched.")+" Continue?",
   "benchmark-all":"Run measured "+benchProfile+" benchmark: "+benchModels+" models × "+benchRepeats+" real requests (limit "+benchMaxRequests+"). This may spend provider credits. Est. budget is not a guaranteed billing cap when provider prices/usage are missing. Continue?",
   "clear-imported":"Delete imported catalog rows? Native models, providers and API keys are retained.",
   "deactivate-all":"Deactivate all All Models catalog rows? Provider accounts are retained.",
   "activate-all":"Reactivate all catalog entries (does not change provider accounts)?"
  };
  if(!window.confirm(messages[type]))return;
  setBusy(type);setError("");
  try{const r=await fetch("/api/model-jobs",{method:"POST",headers:{"Content-Type":"application/json"},
    body:JSON.stringify({type,options:{maxModels:type==="benchmark-all"?benchModels:maxModels,
     allowPaid:["test-all","benchmark-all"].includes(type),
     profile:benchProfile,repeats:benchRepeats,
     concurrency:benchConcurrency,protocol:benchProtocol,
     modelIds:benchSelected.split(/[\n,]+/).map(x=>x.trim()).filter(Boolean),
     maxRequests:type==="test-all"?testMaxRequests:benchMaxRequests,
     maxEstimatedUsd:type==="test-all"?testMaxUsd:benchMaxUsd,
     maxOutputTokens:type==="test-all"?testMaxOutput:benchMaxOutput,
     allowUnknownPrice:type==="test-all"&&testUnknownPrice}})});
   const d=await r.json();if(!r.ok)throw Error(d.error||"Could not queue job");await load();
  }catch(e){setError(e.message)}finally{setBusy("")}
 }
 async function inspectEstimate(){
  setBusy("preflight");setError("");
  try{
   const r=await fetch("/api/benchmark/preflight",{
    method:"POST",headers:{"Content-Type":"application/json"},
    body:JSON.stringify({profile:benchProfile,protocol:benchProtocol,maxModels:benchModels,
     repeats:benchRepeats,maxOutputTokens:benchMaxOutput,
     modelIds:benchSelected.split(/[\n,]+/).map(x=>x.trim()).filter(Boolean)})
   });
   const data=await r.json();
   if(!r.ok)throw Error(data.error||"Unable to review configured pricing");
   setPreflight({key:preflightKey,data});
  }catch(e){setError(e.message);setPreflight(null)}
  finally{setBusy("")}
 }
 async function toggleJobDetails(id){
  if(expandedJob===id){setExpandedJob(null);setJobDetails(null);return;}
  setExpandedJob(id);setJobDetails(null);
  try{
   const r=await fetch("/api/model-jobs/"+encodeURIComponent(id),{cache:"no-store"});
   const payload=await r.json();
   if(!r.ok||!payload.job)throw Error(payload.error||"Cannot load job details");
   setJobDetails(payload.job);
  }catch(error){setError(error.message);}
 }
 async function changeJob(id,operation){
  const r=await fetch("/api/model-jobs/"+encodeURIComponent(id),{method:"POST",headers:{"Content-Type":"application/json"},
   body:JSON.stringify({action:operation})});
  if(!r.ok)setError("Unable to "+operation+" job");else await load();
 }
 return <main className="flex min-w-0 flex-col gap-5">
  <header><h1 className="text-xl font-semibold">All Models <span className="text-sm font-normal text-text-muted">({total})</span></h1>
   <p className="text-sm text-text-muted">All providers in one catalog. Import and Test All keep running on the server after closing this tab.</p></header>
  <div className="flex flex-wrap gap-2">
   {[["import-all","Import All","cloud_download"],["test-all","Test All (up to "+maxModels+")","science"],
    ["clear-imported","Delete All (Imported)","delete_outline"],["deactivate-all","Deactivate All","block"],["activate-all","Activate All","check_circle"]].map(([kind,label,icon])=>
    <button key={kind} type="button" onClick={()=>action(kind)} disabled={!!busy||(kind==="test-all"&&maxModels>testMaxRequests)}
     className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-card px-3 py-2 text-xs hover:bg-sidebar disabled:opacity-40">
     <span className="material-symbols-outlined text-[17px]">{icon}</span>{busy===kind?"Queuing...":label}</button>)}
  </div>
  <label className="flex flex-wrap items-center gap-2 text-xs text-text-muted">Max enabled text models per Test All
    <input aria-label="Maximum models per job" type="number" min="1" max="10000" value={maxModels}
     onChange={e=>setMaxModels(Math.max(1,Math.min(10000,Number(e.target.value)||1)))}
     className="w-24 rounded border border-border bg-transparent px-2 py-1.5 text-text-main"/>
   </label>
  <section className="rounded-xl border border-border bg-card p-3 space-y-2" aria-label="Test All safeguards">
    <h2 className="text-sm font-semibold">Test All — paid-request limits</h2>
    <div className="flex flex-wrap items-center gap-3 text-xs">
      <label>Max dispatches <input aria-label="Test All maximum paid requests" className="ml-1 w-24 rounded border border-border bg-transparent p-2" type="number" min="1" max="10000" value={testMaxRequests} onChange={e=>setTestMaxRequests(Math.max(1,Math.min(10000,Number(e.target.value)||1)))}/></label>
      <label>Estimated USD ceiling <input aria-label="Test All estimated USD ceiling" className="ml-1 w-20 rounded border border-border bg-transparent p-2" type="number" min="0.01" max="100" step="0.01" value={testMaxUsd} onChange={e=>setTestMaxUsd(Math.max(.01,Math.min(100,Number(e.target.value)||.01)))}/></label>
      <label>Output tokens/request <input aria-label="Test All output token limit" className="ml-1 w-20 rounded border border-border bg-transparent p-2" type="number" min="16" max="1024" value={testMaxOutput} onChange={e=>setTestMaxOutput(Math.max(16,Math.min(1024,Number(e.target.value)||16)))}/></label>
      <label className="flex items-center gap-2"><input aria-label="Test All allow unknown price" type="checkbox" checked={testUnknownPrice} onChange={e=>setTestUnknownPrice(e.target.checked)}/> Allow tests without known pricing (not cost-bounded)</label>
    </div>
    {maxModels>testMaxRequests&&<p role="alert" className="text-amber-500 text-xs">Requested model count exceeds maximum paid dispatches. Adjust a limit before starting.</p>}
    <p className="text-xs text-text-muted">Server checks request count and configured-price estimates before each dispatch. The USD estimate is not a guaranteed provider invoice. Unpriced models are skipped unless explicitly allowed.</p>
  </section>
  <section className="rounded-xl border border-border bg-card p-3 space-y-2" aria-label="Catalog Maintenance">
    <h2 className="text-sm font-semibold">Catalog freshness &amp; provider health</h2>
    {providerHealth&&<p className="text-xs text-text-muted">Providers: {providerHealth.totals?.providers} ·
      Models: {providerHealth.totals?.models} · Stale (7d): {providerHealth.totals?.staleModels} ·
      Rate-limited accounts: {providerHealth.totals?.limitedAccounts} ·
      Models cooling down: {providerHealth.totals?.cooldownModels}.
      These are locally observed states, not upstream quota balances.</p>}
    {maintenance&&<div className="flex flex-wrap items-center gap-3 text-xs">
      <label className="flex items-center gap-2">
       <input aria-label="Enable scheduled catalog refresh" type="checkbox" checked={maintenance.enabled}
        onChange={e=>setMaintenance({...maintenance,enabled:e.target.checked})}/> Enable scheduled catalog refresh
      </label>
      <select aria-label="Catalog refresh interval" value={maintenance.intervalHours}
       onChange={e=>setMaintenance({...maintenance,intervalHours:Number(e.target.value)})}
       className="rounded border border-border bg-card p-2">
       {[6,12,24,48,72,168].map(h=><option key={h} value={h}>{h} hours</option>)}
      </select>
      <button type="button" onClick={saveMaintenance} className="rounded border border-border px-3 py-2">Save schedule</button>
      <span className="text-text-muted">Default OFF; import metadata only, never paid Test All or Benchmark All</span>
    </div>}
  </section>
  <section className="rounded-xl border border-border bg-card p-3 space-y-3" aria-label="Benchmark Jobs">
    <h2 className="font-semibold text-sm">Benchmark All — paid, bounded measurement</h2>
    <div className="flex flex-wrap gap-3 text-xs">
     <label>Profile <select aria-label="Benchmark job profile" value={benchProfile} onChange={e=>{const p=e.target.value;setBenchProfile(p);
        setBenchMaxOutput(({latency:64,streaming:128,stability:64,quality:96,tool:96})[p]||128);
        if(p!=="stability")setBenchConcurrency(1)}} className="block rounded border border-border bg-card p-2 mt-1">
      <option value="streaming">Streaming (TTFT/TPS)</option><option value="latency">Latency</option>
      <option value="stability">Stability</option><option value="quality">Objective task conformance</option><option value="tool">Tool calling</option>
     </select></label>
     {[[benchModels,setBenchModels,"Models",1,12],[benchRepeats,setBenchRepeats,"Repeats / model",5,50],
       [benchMaxOutput,setBenchMaxOutput,"Output cap / request",16,256],
       [benchMaxRequests,setBenchMaxRequests,"Max paid requests",5,200],
       [benchMaxUsd,setBenchMaxUsd,"Estimated USD ceiling",1,100]].map(([v,set,label,min,max])=>
      <label key={label}>{label}<input aria-label={label} type="number" min={min} max={max} value={v}
       onChange={e=>set(Math.max(min,Math.min(max,Number(e.target.value)||min)))}
       className="block mt-1 w-32 rounded border border-border bg-transparent p-2"/></label>)}
    </div>
    <div className="flex flex-wrap gap-3 text-xs">
      <label>Protocol <select aria-label="Benchmark job protocol" value={benchProtocol}
        onChange={e=>setBenchProtocol(e.target.value)}
        className="mt-1 block rounded border border-border bg-card p-2">
        <option value="chat">OpenAI Chat</option><option value="responses">OpenAI Responses</option><option value="anthropic">Anthropic Messages</option><option value="gemini">Gemini Content</option>
       </select></label>
      <label>Stability concurrency <select aria-label="Benchmark concurrency" value={benchConcurrency}
       onChange={e=>setBenchConcurrency(Number(e.target.value))}
       className="mt-1 block rounded border border-border bg-card p-2">
       <option value={1}>1 request at once</option><option value={2}>2 requests at once</option>
       <option value={4}>4 requests at once</option>
      </select></label>
      <label className="flex-1 min-w-[240px]">Specific models (optional, one provider/model per line)
       <textarea aria-label="Benchmark model shortlist" rows={2} value={benchSelected}
        onChange={e=>setBenchSelected(e.target.value)}
        placeholder="provider/model-1&#10;provider/model-2"
        className="mt-1 block w-full rounded border border-border bg-transparent p-2 font-mono text-xs"/>
      </label>
    </div>
    <p className="text-xs text-text-muted">Total planned requests: {(benchSelected.trim()?benchSelected.split(/[\n,]+/).filter(Boolean).length:benchModels)*benchRepeats}. Requires explicit confirmation. Usage and pricing can be missing, so USD cap is an estimate, not a guaranteed provider charge. Unverified models never receive a fabricated score.</p>
    <button type="button" className="mr-2 rounded-lg border border-border px-3 py-2 text-xs"
      onClick={inspectEstimate} disabled={!!busy}>Review Model &amp; Cost Estimate</button>
    <button type="button" disabled={!!busy||(benchSelected.trim()?benchSelected.split(/[\n,]+/).filter(Boolean).length:benchModels)*benchRepeats>benchMaxRequests}
      onClick={()=>action("benchmark-all")}
      className="rounded-lg bg-primary px-3 py-2 text-xs text-white disabled:opacity-40">
      {busy==="benchmark-all"?"Queueing...":"Benchmark All"}
    </button>
   </section>
  {validPreflight&&<div role="status" className="space-y-2 rounded-lg border border-border p-3 text-xs">
   <strong>Preflight (no inference): {validPreflight.plannedRequests} requests;
     {validPreflight.pricedModels}/{validPreflight.selected} price cards known;
     configured-price estimate USD {validPreflight.estimatedUsdConfiguredPrices}</strong>
   <p className="text-text-muted">Assumes {validPreflight.inputTokensAssumed} input tokens/request.
     Not a guaranteed provider billing cap.</p>
   <div className="max-h-40 overflow-auto">
    {(validPreflight.items||[]).map(x=><p key={x.modelId} className="border-b border-border/50 py-1">
     {x.modelId}: {x.compatible?"Eligible":"Unsupported"}; {x.stale?"Stale catalog":"Recent catalog"};
     {x.estimatedUsdTotal===null?"Price unknown":"Est. USD "+x.estimatedUsdTotal}
    </p>)}
   </div>
   {(validPreflight.warnings||[]).map((w,i)=><p key={i} className="text-amber-600">{w}</p>)}
  </div>}
  <p className="text-xs text-text-muted">Import All scans every active provider account and stores discovered models in PostgreSQL. Test All scans up to the configured number of enabled text models, stores each result and runs in the background even after closing the tab. Paid inference needs confirmation. Delete does not remove provider credentials.</p>
  {error&&<p role="alert" className="rounded border border-red-500/40 p-3 text-xs text-red-400">{error}</p>}
  <section className="rounded-xl border border-border bg-card p-4">
   <h2 className="mb-2 text-sm font-semibold">Background jobs</h2>
   {!jobs.length?<p className="text-sm text-text-muted">No jobs yet</p>:jobs.slice(0,7).map(j=>
    <div className="mb-2 rounded border border-border p-3 text-xs" key={j.id}>
     <div className="flex flex-wrap items-center justify-between gap-2">
      <strong>{j.type}</strong>
      <span>{j.state} · {j.completed||0}/{j.total||0} accounts/models · {j.passed||0} passed · {j.failed||0} failed · {j.skipped||0} skipped
        {j.type==="import-all"?" · "+(j.reportedModels||0)+" provider-advertised model entries":""}</span>
      <div className="flex gap-2">
       <button className="underline" onClick={()=>toggleJobDetails(j.id)}>
        {expandedJob===j.id?"Hide details":"View saved details"}
       </button>
       {j.state==="running"&&<button className="underline" onClick={()=>changeJob(j.id,"pause")}>Pause</button>}
       {j.state==="paused"&&<button className="underline" onClick={()=>changeJob(j.id,"resume")}>Resume</button>}
       {["queued","running","paused","pausing"].includes(j.state)&&<button className="underline" onClick={()=>changeJob(j.id,"cancel")}>Cancel</button>}
      </div>
     </div>
     {expandedJob===j.id&&jobDetails?.id===j.id&&<div className="mt-2 max-h-60 overflow-auto rounded border border-border p-2" aria-label="Saved job items">
      {(jobDetails.items||[]).map(item=><div key={item.id} className="border-b border-border/40 py-1">
       {item.provider||""} {item.modelid||""} · {item.state}
       {item.importedcount!==null&&item.importedcount!==undefined?" · "+item.importedcount+" model entries":""}
       {item.importsource==="fallback"?" (static fallback)":""}
       {item.error?" · "+item.error:""}
      </div>)}
      {(jobDetails.items||[]).length>=200&&<p className="text-text-muted">First 200 saved account/model results shown</p>}
     </div>}
     <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-sidebar">
      <div className="h-full bg-primary transition-all" style={{width:(j.total?Math.min(100,100*(j.completed||0)/j.total):0)+"%"}}/></div>
    </div>)}
  </section>
  <section className="rounded-xl border border-border bg-card p-3">
   <div className="mb-3 flex flex-wrap justify-between gap-2">
    <input aria-label="Search all models" value={query} onChange={e=>{setQuery(e.target.value);setOffset(0)}}
      placeholder="Search model / provider..." className="w-64 max-w-full rounded-lg border border-border bg-transparent px-3 py-2 text-sm"/>
    <div className="flex items-center gap-2">
     <select aria-label="Sort models" value={sort} onChange={e=>{setSort(e.target.value);setOffset(0)}}
      className="rounded border border-border bg-card px-2 py-2 text-xs">
      <option value="provider">Provider</option><option value="model">Model</option>
      <option value="latency">Fastest response</option><option value="status">Test status</option>
      <option value="last-test">Last tested</option>
     </select>
     <button type="button" onClick={load} className="rounded border border-border px-3 py-2 text-xs">Refresh</button>
    </div>
   </div>
   <div className="w-full overflow-x-auto">
    <table className="w-full min-w-[950px] text-left text-xs">
     <thead><tr className="border-b border-border text-text-muted">
      {["Provider","Model","Kind","Source","Active","Test","Latency","Last Tested","Error"].map(n=><th className="px-3 py-2" key={n}>{n}</th>)}
     </tr></thead>
     <tbody>{models.map(m=><tr key={m.id} className="border-b border-border/40 hover:bg-sidebar">
      <td className="px-3 py-3">{m.provider}</td><td className="max-w-[350px] break-all px-3 py-3 font-mono">{m.model}</td>
      <td className="px-3 py-3">{m.kind}</td><td className="px-3 py-3">{m.source}</td>
      <td className="px-3 py-3">{m.enabled?"Yes":"No"}</td>
      <td className="px-3 py-3">{m.testok===null?"Not tested":m.testok?"Passed":"Failed"}</td>
      <td className="px-3 py-3">{m.latencyms===null?"—":m.latencyms+" ms"}</td>
      <td className="whitespace-nowrap px-3 py-3">{m.lasttest?new Date(m.lasttest).toLocaleString():"—"}</td>
      <td className="max-w-56 break-words px-3 py-3" title={m.error||""}>{m.error||"—"}</td>
     </tr>)}</tbody></table>
    {!models.length&&<p className="py-8 text-center text-sm text-text-muted">Catalog empty. Click Import All to discover providers.</p>}
   </div>
   <div className="mt-3 flex justify-between text-xs text-text-muted">
    <span>{total?offset+1:0}–{Math.min(total,offset+models.length)} of {total}</span>
    <div className="flex gap-2"><button disabled={offset===0} onClick={()=>setOffset(Math.max(0,offset-100))}>Previous</button>
     <button disabled={offset+100>=total} onClick={()=>setOffset(offset+100)}>Next</button></div>
   </div>
  </section>
  <BenchmarkLeaderboard />
 </main>
}
