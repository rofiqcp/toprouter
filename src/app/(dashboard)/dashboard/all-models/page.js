"use client";
import {useCallback,useEffect,useRef,useState} from "react";
import BenchmarkLeaderboard from "./components/BenchmarkLeaderboard";
import BenchmarkModelPicker from "./components/BenchmarkModelPicker";
import AcademicBenchmark from "./components/AcademicBenchmark";
export default function AllModelsPage(){
 const [tab,setTab]=useState("benchmark"),[benchmarkMode,setBenchmarkMode]=useState("academic");
 const [models,setModels]=useState([]),[total,setTotal]=useState(0);
 const [jobs,setJobs]=useState([]),[query,setQuery]=useState("");
 const [catalogStatus,setCatalogStatus]=useState({loading:true,error:"",updatedAt:null});
 const [jobsError,setJobsError]=useState("");
 const [expandedJob,setExpandedJob]=useState(null),[jobDetails,setJobDetails]=useState(null);
 const [jobDetailsLoading,setJobDetailsLoading]=useState(false),[jobActionBusy,setJobActionBusy]=useState("");
 const jobRequest=useRef(null),jobActionLock=useRef(false);
 const [offset,setOffset]=useState(0),[busy,setBusy]=useState(""),[error,setError]=useState("");
 const [sort,setSort]=useState("provider"),[maxModels,setMaxModels]=useState(100);
 const [testMaxRequests,setTestMaxRequests]=useState(100),[testMaxUsd,setTestMaxUsd]=useState(1);
 const [testMaxOutput,setTestMaxOutput]=useState(256),[testUnknownPrice,setTestUnknownPrice]=useState(false);
 const [benchProfile,setBenchProfile]=useState("suite"),[benchRepeats,setBenchRepeats]=useState(20);
 const [benchMaxOutput,setBenchMaxOutput]=useState(256);
 const [benchConcurrency,setBenchConcurrency]=useState(1),[benchSelected,setBenchSelected]=useState("");
 const [benchProtocol,setBenchProtocol]=useState("chat");
 const [maintenance,setMaintenance]=useState(null),[providerHealth,setProviderHealth]=useState(null);
 const [benchMaxRequests,setBenchMaxRequests]=useState(800),[benchMaxUsd,setBenchMaxUsd]=useState(3);
 const [preflight,setPreflight]=useState(null);
 const preflightKey=JSON.stringify({benchProfile,benchRepeats,benchMaxOutput,benchProtocol,benchConcurrency,benchSelected,benchMaxRequests,benchMaxUsd});
 const validPreflight=preflight?.key===preflightKey?preflight.data:null;
 const selectedIds=[...new Set(benchSelected.split(/[\n,]+/).map(x=>x.trim()).filter(Boolean))];
 const plannedRequests=selectedIds.length*benchRepeats;
 const canRun=selectedIds.length>0&&plannedRequests<=benchMaxRequests&&validPreflight?.allCompatible===true;
 const activeRequest=useRef(null);
 const load=useCallback(()=>{
  if(typeof document!=="undefined"&&document.hidden)return Promise.resolve();
  const params=new URLSearchParams({q:query,sort,limit:"100",offset:String(offset)});
  const key=params.toString();
  if(activeRequest.current?.key===key)return activeRequest.current.promise;
  activeRequest.current?.controller.abort();
  const controller=new AbortController();
  const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(20000)]);
  const flight={key,controller,promise:null};
  activeRequest.current=flight;
  const getJson=async(url)=>{
   const response=await fetch(url,{cache:"no-store",signal});
   if(!response.ok)throw Error("HTTP "+response.status);
   return response.json();
  };
  setCatalogStatus(previous=>({...previous,loading:true}));
  flight.promise=Promise.allSettled([
   getJson("/api/all-models?"+key),
   getJson("/api/model-jobs"),
  ]).then(([catalog,jobList])=>{
   if(controller.signal.aborted||activeRequest.current!==flight)return;
   if(catalog.status==="fulfilled"){
    setModels(catalog.value.models||[]);setTotal(catalog.value.total||0);
    if(offset>0&&offset>=(catalog.value.total||0))setOffset(Math.max(0,Math.floor(((catalog.value.total||0)-1)/100)*100));
    setCatalogStatus({loading:false,error:"",updatedAt:new Date()});
   }else setCatalogStatus(previous=>({...previous,loading:false,error:"Catalog could not be refreshed. Showing last loaded results."}));
   if(jobList.status==="fulfilled"){setJobs(jobList.value.jobs||[]);setJobsError("");}
   else setJobsError("Job status is temporarily unavailable. Showing last loaded results.");
  }).finally(()=>{if(activeRequest.current===flight)activeRequest.current=null;});
  return flight.promise;
 },[query,offset,sort]);
 const pollingMs=jobs.some(j=>["queued","running","paused","pausing","cancelling"].includes(j.state))?3500:15000;
 useEffect(()=>{
  const first=setTimeout(load,query ? 200 : 0);
  const t=setInterval(load,pollingMs);
  const visibility=()=>{if(!document.hidden)void load();};
  document.addEventListener("visibilitychange",visibility);
  return()=>{clearTimeout(first);clearInterval(t);document.removeEventListener("visibilitychange",visibility);activeRequest.current?.controller.abort();activeRequest.current=null;};
 },[load,pollingMs]);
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
   "benchmark-all":"Run measured "+benchProfile+" benchmark: "+selectedIds.length+" models × "+benchRepeats+" real requests (limit "+benchMaxRequests+"). This may spend provider credits. Est. budget is not a guaranteed billing cap when provider prices/usage are missing. Continue?",
   "clear-imported":"Delete imported catalog rows? Native models, providers and API keys are retained.",
   "deactivate-all":"Deactivate all All Models catalog rows? Provider accounts are retained.",
   "activate-all":"Reactivate all catalog entries (does not change provider accounts)?"
  };
  if(!window.confirm(messages[type]))return;
  setBusy(type);setError("");
  try{const r=await fetch("/api/model-jobs",{method:"POST",headers:{"Content-Type":"application/json"},
    body:JSON.stringify({type,options:{maxModels:type==="benchmark-all"?selectedIds.length:maxModels,
     allowPaid:["test-all","benchmark-all"].includes(type),
     profile:benchProfile,repeats:benchRepeats,
     concurrency:benchConcurrency,protocol:benchProtocol,
     modelIds:selectedIds,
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
    body:JSON.stringify({profile:benchProfile,protocol:benchProtocol,maxModels:selectedIds.length,
     repeats:benchRepeats,maxOutputTokens:benchMaxOutput,
     modelIds:selectedIds})
   });
   const data=await r.json();
   if(!r.ok)throw Error(data.error||"Unable to review configured pricing");
   setPreflight({key:preflightKey,data});
  }catch(e){setError(e.message);setPreflight(null)}
  finally{setBusy("")}
 }
 useEffect(()=>()=>{jobRequest.current?.abort();},[]);
 async function toggleJobDetails(id){
  jobRequest.current?.abort();jobRequest.current=null;
  setJobDetails(null);setError("");
  if(expandedJob===id){setExpandedJob(null);setJobDetailsLoading(false);return;}
  setExpandedJob(id);setJobDetailsLoading(true);
  const controller=new AbortController();jobRequest.current=controller;
  try{
   const r=await fetch("/api/model-jobs/"+encodeURIComponent(id),{cache:"no-store",signal:AbortSignal.any([controller.signal,AbortSignal.timeout(15000)])});
   const payload=await r.json();
   if(!r.ok||!payload.job)throw Error(payload.error||"Cannot load job details");
   if(jobRequest.current===controller&&!controller.signal.aborted)setJobDetails(payload.job);
  }catch(e){if(jobRequest.current===controller&&!controller.signal.aborted)setError(e.message);}
  finally{if(jobRequest.current===controller){jobRequest.current=null;setJobDetailsLoading(false);}}
 }
 async function changeJob(id,operation){
  if(jobActionLock.current)return;
  if(operation==="cancel"&&!window.confirm("Cancel this job? Completed results will be retained."))return;
  jobActionLock.current=true;setJobActionBusy(id);setError("");
  try{
   const r=await fetch("/api/model-jobs/"+encodeURIComponent(id),{method:"POST",headers:{"Content-Type":"application/json"},
    body:JSON.stringify({action:operation}),signal:AbortSignal.timeout(15000)});
   if(!r.ok){const d=await r.json().catch(()=>({}));throw Error(d.error||"Unable to "+operation+" job");}
   // A poll started before mutation may contain an obsolete state. Force a new one.
   activeRequest.current?.controller.abort();activeRequest.current=null;await load();
  }catch(e){setError(e.message||"Job action failed");}
  finally{jobActionLock.current=false;setJobActionBusy("");}
 }
 return <section aria-label="Model management" className="flex min-w-0 flex-col gap-5">
  <header className="flex flex-wrap items-start justify-between gap-3">
   <div><p className="text-lg font-semibold tabular-nums">{catalogStatus.updatedAt?total.toLocaleString():"—"} <span className="text-sm font-normal text-text-muted">{query?"matching models":"unique catalog models"}</span></p></div>
   <div role="status" className="flex items-center gap-2 rounded-lg border border-border bg-card px-3 py-2 text-xs text-text-muted">
    <span className={"size-2 rounded-full "+(catalogStatus.error?"bg-amber-500":catalogStatus.loading?"bg-primary animate-pulse":"bg-green-500")} aria-hidden="true"/>
    {catalogStatus.loading?"Refreshing catalog…":catalogStatus.error?"Refresh failed":catalogStatus.updatedAt?"Updated "+catalogStatus.updatedAt.toLocaleTimeString():"Not loaded"}
   </div>
  </header>
  <nav className="flex flex-wrap gap-1 border-b border-border" aria-label="All Models sections">
   {[["benchmark","Benchmark"],["catalog","Model catalog"],["jobs","Job history"]].map(([id,label])=><button key={id} type="button" aria-pressed={tab===id} onClick={()=>setTab(id)} className={"px-3 sm:px-4 py-3 text-sm font-medium border-b-2 "+(tab===id?"border-primary text-primary":"border-transparent text-text-muted")}>{label}{id==="benchmark"&&selectedIds.length>0?" ("+selectedIds.length+")":""}</button>)}
  </nav>
  {tab==="catalog"&&<>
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
  </>}
  {tab==="benchmark"&&<>
  <section className="rounded-xl border border-border bg-card p-4 sm:p-5 space-y-3">
   <div><h2 className="font-semibold text-lg">Model evaluation</h2><p className="text-sm text-text-muted">Compare intelligence with real tasks; measure speed separately.</p></div>
   <div className="flex gap-2 flex-wrap">{[["academic","Intelligence & coding"],["quick","Speed & quick diagnostics"]].map(([id,label])=><button key={id} type="button" onClick={()=>setBenchmarkMode(id)} className={"rounded-lg border px-4 py-2 text-sm "+(benchmarkMode===id?"border-primary bg-primary/10 text-primary":"border-border text-text-muted")}>{label}</button>)}</div>
   <BenchmarkModelPicker selected={selectedIds} onChange={ids=>setBenchSelected(ids.join("\n"))}/>
  </section>
  {benchmarkMode==="academic"?<AcademicBenchmark selected={selectedIds} jobList={jobs} onQueued={load}/>:<>
  <section className="rounded-xl border border-border bg-card p-4 sm:p-5 space-y-4" aria-label="Benchmark Jobs">
    <div><h2 className="font-semibold text-lg">Quick diagnostics</h2><p className="text-sm text-text-muted">Speed, reliability and small local screening tests, separate from academic scores.</p></div>
    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
     {[["suite","Quality screening","20 objective tasks • math, reasoning, code tracing, instructions and retrieval"],["streaming","Speed","TTFT, output tokens/s and end-to-end latency"],["tool","Tool calling","Validate function name and exact arguments"],["stability","Reliability","Repeat requests, including concurrent requests"],["latency","Latency","Non-stream response time"],["quality","Basic conformance","Five simple objective tasks"]].map(([id,label,description])=><button key={id} type="button" onClick={()=>{setBenchProfile(id);setBenchMaxOutput(({latency:64,streaming:128,stability:64,quality:96,tool:96,suite:256})[id]);setBenchRepeats(id==="suite"?20:5);if(id!=="stability")setBenchConcurrency(1);if(id==="tool")setBenchProtocol("chat");}} aria-pressed={benchProfile===id} className={"text-left rounded-lg border p-3 transition-colors "+(benchProfile===id?"border-primary bg-primary/10":"border-border hover:bg-sidebar")}><strong className="block text-sm">{label}</strong><span className="text-xs text-text-muted">{description}</span></button>)}
    </div>
    {benchProfile==="suite"&&<p className="text-xs text-text-muted">TopRouter Screening v1 is a local screening suite, not SWE-bench, GPQA, HLE or a published leaderboard. All 20 tasks run once per model.</p>}
    <div className="flex flex-wrap gap-3 text-xs">
     {[[benchRepeats,setBenchRepeats,"Requests / model",5,50],
       [benchMaxOutput,setBenchMaxOutput,"Output cap / request",16,256],
       [benchMaxRequests,setBenchMaxRequests,"Max paid requests",5,1000],
       [benchMaxUsd,setBenchMaxUsd,"Estimated USD ceiling",1,100]].map(([v,set,label,min,max])=>
      <label key={label}>{label}<input aria-label={label} type="number" min={min} max={max} value={v} disabled={label==="Requests / model"&&benchProfile==="suite"}
       onChange={e=>set(Math.max(min,Math.min(max,Number(e.target.value)||min)))}
       className="block mt-1 w-32 rounded border border-border bg-transparent p-2"/></label>)}
    </div>
    <div className="flex flex-wrap gap-3 text-xs">
      <label>Protocol <select aria-label="Benchmark job protocol" value={benchProtocol}
        onChange={e=>setBenchProtocol(e.target.value)}
        className="mt-1 block rounded border border-border bg-card p-2">
        <option value="chat">OpenAI Chat</option><option value="responses">OpenAI Responses</option><option value="anthropic">Anthropic Messages</option><option value="gemini">Gemini Content</option>
       </select></label>
      <label>Stability concurrency <select aria-label="Benchmark concurrency" disabled={benchProfile!=="stability"} value={benchConcurrency}
       onChange={e=>setBenchConcurrency(Number(e.target.value))}
       className="mt-1 block rounded border border-border bg-card p-2">
       <option value={1}>1 request at once</option><option value={2}>2 requests at once</option>
       <option value={4}>4 requests at once</option>
      </select></label>
    </div>
    <div className="rounded-lg border border-border p-3 flex flex-wrap items-center justify-between gap-3">
     <div><p className="font-semibold text-sm">{selectedIds.length} models · {plannedRequests} requests</p><p className="text-xs text-text-muted">Models are queued server-side; results are saved to PostgreSQL. Unknown pricing may incur charges.</p></div>
     <div className="flex flex-wrap gap-2"><button type="button" className="rounded-lg border border-border px-3 py-2 text-xs disabled:opacity-40" onClick={inspectEstimate} disabled={!!busy||!selectedIds.length||plannedRequests>benchMaxRequests}>Review model &amp; cost</button>
     <button type="button" disabled={!!busy||!canRun} onClick={()=>action("benchmark-all")} className="rounded-lg bg-primary px-4 py-2 text-sm text-white disabled:opacity-40">{busy==="benchmark-all"?"Queueing...":"Run benchmark"}</button></div>
    </div>
    {plannedRequests>benchMaxRequests&&<p className="text-xs text-amber-500">Increase the request limit or reduce the selection.</p>}
    {!validPreflight&&<p className="text-xs text-text-muted">Review the cost estimate to enable Run benchmark.</p>}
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
  <BenchmarkLeaderboard initialProfile="suite"/>
  </>}
  </>}
  {tab==="catalog"&&<p className="text-xs text-text-muted">Import All scans every active provider account and stores discovered models in PostgreSQL. Test All scans up to the configured number of enabled text models, stores each result and runs in the background even after closing the tab. Paid inference needs confirmation. Delete does not remove provider credentials.</p>}
  {catalogStatus.error&&<p role="alert" className="rounded-lg border border-amber-500/40 p-3 text-xs text-amber-600 dark:text-amber-400">{catalogStatus.error}</p>}
  {jobsError&&<p role="alert" className="rounded-lg border border-amber-500/40 p-3 text-xs text-amber-600 dark:text-amber-400">{jobsError}</p>}
  {error&&<p role="alert" className="rounded border border-red-500/40 p-3 text-xs text-red-400">{error}</p>}
  {(tab==="jobs"||tab==="benchmark")&&<section className="rounded-xl border border-border bg-card p-4">
   <h2 className="mb-2 text-sm font-semibold">{tab==="jobs"?"Recent jobs":"Active jobs"}</h2>
   {tab==="benchmark"&&!jobs.some(j=>["queued","running","paused","pausing","cancelling"].includes(j.state))&&jobs.length>0&&<p className="text-sm text-text-muted">No active jobs. See Job history for past results.</p>}
   {!jobs.length?<p className="text-sm text-text-muted">No jobs yet</p>:(tab==="jobs"?jobs:jobs.filter(j=>["queued","running","paused","pausing","cancelling"].includes(j.state)).slice(0,7)).map(j=>
    <div className="mb-2 rounded border border-border p-3 text-xs" key={j.id}>
     <div className="flex flex-wrap items-center justify-between gap-2">
      <strong>{j.type}</strong>
      <span>{j.state} · {j.completed||0}/{j.total||0} accounts/models · {j.passed||0} passed · {j.failed||0} failed · {j.skipped||0} skipped
        {j.type==="import-all"?" · "+(j.reportedModels||0)+" provider-advertised model entries":""}</span>
      <div className="flex gap-2">
       <button type="button" className="underline" aria-expanded={expandedJob===j.id} onClick={()=>toggleJobDetails(j.id)}>
        {expandedJob===j.id?"Hide details":"View saved details"}
       </button>
       {["queued","running"].includes(j.state)&&<button type="button" disabled={!!jobActionBusy} className="underline disabled:opacity-50" onClick={()=>changeJob(j.id,"pause")}>Pause</button>}
       {j.state==="paused"&&<button type="button" disabled={!!jobActionBusy} className="underline disabled:opacity-50" onClick={()=>changeJob(j.id,"resume")}>Resume</button>}
       {["queued","running","paused","pausing"].includes(j.state)&&<button type="button" disabled={!!jobActionBusy} className="underline disabled:opacity-50" onClick={()=>changeJob(j.id,"cancel")}>Cancel</button>}
      </div>
     </div>
     {expandedJob===j.id&&jobDetailsLoading&&<p role="status" className="mt-2 text-text-muted">Loading saved details…</p>}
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
  </section>}
  {tab==="catalog"&&<section className="rounded-xl border border-border bg-card p-3">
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
     <button type="button" onClick={load} disabled={catalogStatus.loading} className="rounded border border-border px-3 py-2 text-xs disabled:opacity-50">{catalogStatus.loading?"Refreshing…":"Refresh"}</button>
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
      <td className="px-3 py-3"><span className={"whitespace-nowrap rounded-md px-2 py-1 "+(m.testok==null?"bg-sidebar text-text-muted":m.testok?"bg-green-500/10 text-green-700 dark:text-green-400":"bg-red-500/10 text-red-700 dark:text-red-400")}>{m.testok==null?"Not tested":m.testok?"Passed":"Failed"}</span></td>
      <td className="px-3 py-3">{m.latencyms===null?"—":m.latencyms+" ms"}</td>
      <td className="whitespace-nowrap px-3 py-3">{m.lasttest?new Date(m.lasttest).toLocaleString():"—"}</td>
      <td className="max-w-56 break-words px-3 py-3" title={m.error||""}>{m.error||"—"}</td>
     </tr>)}</tbody></table>
    {!models.length&&<p className="py-8 text-center text-sm text-text-muted">{catalogStatus.loading?"Loading model catalog…":catalogStatus.error?"Unable to load models. Refresh to retry.":query?"No models match your search.":"Catalog empty. Click Import All to discover providers."}</p>}
   </div>
   <div className="mt-3 flex justify-between text-xs text-text-muted">
    <span>{total?offset+1:0}–{Math.min(total,offset+models.length)} of {total}</span>
    <div className="flex gap-2"><button type="button" className="rounded border border-border px-3 py-2 disabled:opacity-40" disabled={offset===0||catalogStatus.loading} onClick={()=>setOffset(Math.max(0,offset-100))}>Previous</button>
     <button type="button" className="rounded border border-border px-3 py-2 disabled:opacity-40" disabled={offset+100>=total||catalogStatus.loading} onClick={()=>setOffset(offset+100)}>Next</button></div>
   </div>
  </section>}
 </section>
}
