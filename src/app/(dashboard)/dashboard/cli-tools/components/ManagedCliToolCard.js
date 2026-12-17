"use client";
import {useState,useEffect} from "react";
import {Card,Button} from "@/shared/components";
export default function ManagedCliToolCard({toolId,tool,baseUrl,models=[]}){
 const endpoint="/api/cli-tools/"+toolId+"-settings";
 const [status,setStatus]=useState(null),[key,setKey]=useState(""),[model,setModel]=useState(""),[url,setUrl]=useState(""),[busy,setBusy]=useState(false),[message,setMessage]=useState(""),[confirmReset,setConfirmReset]=useState(false);
 const [reasoning,setReasoning]=useState(false),[vision,setVision]=useState(false);
 async function load(){const r=await fetch(endpoint,{cache:"no-store"});if(r.ok)setStatus(await r.json());else setMessage("Status unavailable: "+r.status);}
 useEffect(()=>{load().catch(()=>setMessage("Status unavailable"));},[endpoint]);
 useEffect(()=>{if(baseUrl)setUrl(baseUrl);},[baseUrl]);
 async function apply(reset=false){
   setBusy(true);setMessage("");
   try{
     const r=await fetch(endpoint,reset?{method:"DELETE"}:{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({baseUrl:url,apiKey:key,model,...(toolId==="pi"?{reasoning,input:vision?["text","image"]:["text"]}:{})})});
     const data=await r.json();if(!r.ok)throw Error(data.error?.message||"Request failed");
     setKey("");setConfirmReset(false);setMessage(reset?"Managed entry removed.":"Configuration saved. Launch the CLI to verify inference.");await load();
   }catch(e){setMessage(e.message)}finally{setBusy(false)}
 }
 return <Card><div className="space-y-3">
  <h3 className="font-medium">{tool.name} connection</h3>
  <p className="text-sm text-text-muted">{status?.binaryInstalled?"CLI detected":status?.configExists?"Config exists; CLI not detected":"CLI installation not detected"} · {status?.hasTopRouter?"TopRouter configured":"Not configured"}</p>
  {status?.configPath&&<code className="block break-all text-xs">{status.configPath}</code>}
  {status?.configError&&<p className="text-sm text-orange-500">{status.configError}</p>}
  <label className="block text-sm">Gateway URL<input className="mt-1 w-full rounded border border-border bg-background p-2" value={url} onChange={e=>setUrl(e.target.value)} /></label>
  <label className="block text-sm">Gateway API key<input autoComplete="off" className="mt-1 w-full rounded border border-border bg-background p-2" type="password" value={key} onChange={e=>setKey(e.target.value)} placeholder="Enter your original key" /></label>
  <p className="text-xs text-text-muted">The original key is required. Stored fingerprints cannot be recovered.</p>
  <label className="block text-sm">Model<input className="mt-1 w-full rounded border border-border bg-background p-2" list="managed-cli-models" value={model} onChange={e=>setModel(e.target.value)} placeholder="provider/model"/><datalist id="managed-cli-models">{models.slice(0,1000).map((m,i)=><option key={m.value+"-"+i} value={m.value}/>)}</datalist></label>
  {toolId==="pi"&&<div className="flex gap-4 text-sm"><label><input type="checkbox" checked={reasoning} onChange={e=>setReasoning(e.target.checked)}/> Reasoning</label><label><input type="checkbox" checked={vision} onChange={e=>setVision(e.target.checked)}/> Image input</label></div>}
  <div className="flex flex-wrap gap-2"><Button disabled={busy||!key||!model||!url} onClick={()=>apply()}>Apply</Button>{status?.hasTopRouter&&<Button disabled={busy} onClick={()=>setConfirmReset(!confirmReset)}>Reset</Button>}</div>
  {confirmReset&&<div className="space-y-2"><p className="text-sm">Remove only the TopRouter-managed configuration?</p><Button disabled={busy} onClick={()=>apply(true)}>Confirm reset</Button></div>}
  <p className="text-xs text-text-muted">Existing unmanaged OpenAI settings are not overwritten. The CLI is not installed automatically.</p>
  {message&&<p role="status" className="text-sm">{message}</p>}
 </div></Card>;
}
