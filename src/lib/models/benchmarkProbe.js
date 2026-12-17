import {checkContract} from "./benchmarkConformance.js";
import {evaluateQuality,qualityTask} from "./benchmarkQuality.js";
import {suiteTask} from "./benchmarkSuite.js";
import {BENCH_PROFILES} from "./benchmarkMetrics.js";
// No prompts, responses, credentials or raw SSE bytes are persisted.
const safeNum=x=>x!==null&&x!==undefined&&Number.isFinite(Number(x))&&Number(x)>=0?Number(x):null;
const elapsed=start=>Math.round(performance.now()-start);
const category=(status,error)=>error?.name==="TimeoutError"||error?.name==="AbortError"?"timeout":status===429?"rate-limited":status>=500?"server-error":status>=400?"client-error":"invalid-response";

export async function probeBenchmark({model,profile="streaming",maxOutputTokens=null,headers,baseUrl="http://127.0.0.1:20128",price=null,caseId=0,protocol="chat",fetchImpl=fetch}){
 if(typeof model!=="string"||model.length>300||!model.includes("/"))throw Error("Model must be provider/model");
 if(!BENCH_PROFILES[profile])throw Error("Unsupported benchmark profile");
 if(!["chat","responses","anthropic","gemini"].includes(protocol))throw Error("Unsupported live benchmark protocol");
 if(["anthropic","gemini"].includes(protocol)&&profile==="streaming")
  throw Error("Native streaming probe unavailable for these protocols");
 if(profile==="tool"&&protocol!=="chat")throw Error("Tool conformance requires chat protocol");
 if(!/^http:\/\/(?:127\.0\.0\.1|localhost):\d{2,5}$/.test(baseUrl))throw Error("Benchmark target must be local gateway");
 const cfg=BENCH_PROFILES[profile],stream=cfg.stream,limit=Math.max(16,Math.min(256,Number(maxOutputTokens)||cfg.maxOutputTokens));
 const scenario=profile==="quality"?qualityTask(caseId):profile==="suite"?suiteTask(caseId):null;
 const prompt=scenario?.prompt||cfg.prompt;
 const toolDef={type:"function",function:{name:"add",description:"Add exactly two integer values",
  parameters:{type:"object",properties:{a:{type:"integer"},b:{type:"integer"}},required:["a","b"],additionalProperties:false}}};
 const payload=protocol==="responses"?
  {model,stream,max_output_tokens:limit,input:[{role:"user",content:prompt}]}:
  protocol==="anthropic"?
  {model,max_tokens:limit,stream:false,messages:[{role:"user",content:prompt}]}:
  protocol==="gemini"?
  {contents:[{role:"user",parts:[{text:prompt}]}],generationConfig:{maxOutputTokens:limit}}:
  {model,stream,max_tokens:limit,temperature:0,messages:[{role:"user",content:prompt}],
   ...(profile==="tool"?{tools:[toolDef],tool_choice:{type:"function",function:{name:"add"}}}:{})};
 if(stream&&protocol==="chat")payload.stream_options={include_usage:true};
 const start=performance.now(),base={model,profile,stream,ok:false,status:0,e2eMs:null,ttftMs:null,tpotMs:null,outputTps:null,inputTokens:null,outputTokens:null,estimatedCostUsd:null,qualityPass:null,errorCategory:null,caseId:scenario?scenario.id:null,
  itlChunkP50Ms:null,chunkCount:0,tokenSource:null,protocol};
 let response;
 try{
  const parts=model.split("/"),provider=parts.shift(),name=parts.join("/");
  if(protocol==="gemini"&&(!/^[a-zA-Z0-9_.:-]+$/.test(provider)||!/^[a-zA-Z0-9_.:-]+$/.test(name)))
   throw Error("Gemini-native gateway supports simple provider/model identifiers only");
  const suffix=protocol==="responses"?"/api/v1/responses":
   protocol==="anthropic"?"/api/v1/messages":
   protocol==="gemini"?"/api/v1beta/models/"+encodeURIComponent(provider)+"/"+encodeURIComponent(name)+":generateContent":
   "/api/v1/chat/completions";
  response=await fetchImpl(baseUrl+suffix,{method:"POST",
   headers:{...headers,...(protocol==="anthropic"?{"anthropic-version":"2023-06-01"}:{})},
   body:JSON.stringify(payload),signal:AbortSignal.timeout(30000)});
  base.status=response.status;
  if(!response.ok){await response.body?.cancel().catch(()=>{});return {...base,e2eMs:elapsed(start),errorCategory:category(response.status)};}
  let output="",inputTokens=null,outputTokens=null,ttftMs=null,error=false,tokenSource=null;
  let lastChunk=null;const chunkIntervals=[];let contentChunks=0;
  const readUsage=u=>{
   if(!u||typeof u!=="object")return;
   inputTokens=safeNum(u.prompt_tokens??u.input_tokens);
   outputTokens=safeNum(u.completion_tokens??u.output_tokens);
   if(outputTokens!==null)tokenSource="provider_usage";
  };
  if(stream){
   if(!response.headers.get("content-type")?.includes("text/event-stream")){
    await response.body?.cancel().catch(()=>{});
    return {...base,e2eMs:elapsed(start),errorCategory:"not-streamed"};
   }
   const reader=response.body.getReader(),decoder=new TextDecoder();
   let pending="",finished=false;
   const processFrame=frame=>{
    if(frame.split(/\r?\n/).some(line=>/^event:\s*error\s*$/i.test(line)))error=true;
    const data=frame.split(/\r?\n/).filter(line=>line.startsWith("data:")).map(line=>line.slice(5).trimStart()).join("\n").trim();
    if(!data)return;
    if(data==="[DONE]"){finished=true;return;}
    try{
     const d=JSON.parse(data);
     if(d?.error||d?.is_error===true){error=true;return;}
     readUsage(d.usage||d.response?.usage);
     if(d.type==="response.completed"||d.type==="response.done")finished=true;
     const delta=d.choices?.[0]?.delta;
     const text=protocol==="responses"?(d.type==="response.output_text.delta"?d.delta||"":""):
       delta?.content??delta?.text??"";
     if(typeof text==="string"&&text){
      const t=elapsed(start);
      if(ttftMs===null)ttftMs=t;
      if(lastChunk!==null)chunkIntervals.push(Math.max(0,t-lastChunk));
      lastChunk=t;contentChunks++;
      output+=(output.length<10000?text.slice(0,10000-output.length):"");
     }
    }catch{error=true}
   };
   while(true){
    const chunk=await reader.read();
    if(chunk.done)break;
    pending+=decoder.decode(chunk.value,{stream:true});
    const frames=pending.split(/\r?\n\r?\n/);pending=frames.pop()||"";
    for(const frame of frames)processFrame(frame);
    if(pending.length>65536){error=true;await reader.cancel().catch(()=>{});break;}
   }
   if(pending.trim())processFrame(pending);
   if(!finished)error=true;
  }else{
   const json=await response.json().catch(()=>null);
   if(!json||json.error||json.is_error){error=true;}
   else{
    const geminiText=json.candidates?.flatMap(c=>c.content?.parts?.map(p=>p.text||"")||[]).join("")||"";
    const anthropicText=json.content?.filter(x=>x.type==="text").map(x=>x.text||"").join("")||"";
    const nativeOutput=Array.isArray(json.output)?json.output.flatMap(x=>(x.content||[]).map(c=>c.text||"")).join(""):null;
    const answer=json.choices?.[0]?.message?.content??json.output_text??nativeOutput??(geminiText||anthropicText||"");
    output=String(answer).slice(0,10000);
    readUsage(protocol==="gemini"?{
      prompt_tokens:json.usageMetadata?.promptTokenCount,
      completion_tokens:json.usageMetadata?.candidatesTokenCount
     }:json.usage);
    if(profile==="tool"){
     const calls=json.choices?.[0]?.message?.tool_calls||[];
     const found=calls.some(t=>{
      if(t.type!=="function"||t.function?.name!=="add")return false;
      try{const args=JSON.parse(t.function.arguments);return args.a===2&&args.b===3}catch{return false}
     });
     if(found)output="[validated-tool-call]";
     else error=true;
    }else if(protocol==="anthropic"&&!checkContract("anthropic-messages",json).ok)error=true;
    else if(protocol==="gemini"&&!checkContract("gemini-content",json).ok)error=true;
   }
  }
  const e2eMs=elapsed(start);
  const ok=!error&&output.trim().length>0;
  const decodeMs=ttftMs===null?null:Math.max(1,e2eMs-ttftMs);
  const tpotMs=decodeMs!==null&&outputTokens>1?Math.round(100*decodeMs/(outputTokens-1))/100:null;
  const outputTps=decodeMs!==null&&outputTokens>1?Math.round(100*1000*(outputTokens-1)/decodeMs)/100:null;
  const estimatedCostUsd=price&&inputTokens!==null&&outputTokens!==null&&
   Number.isFinite(Number(price.input))&&Number.isFinite(Number(price.output))?
   Math.round(1e8*(inputTokens*Number(price.input)+outputTokens*Number(price.output))/1e6)/1e8:null;
  return {...base,ok,status:response.status,e2eMs,ttftMs,tpotMs,outputTps,
   inputTokens,outputTokens,estimatedCostUsd,
   qualityPass:profile==="tool"?ok:profile==="quality"?ok&&evaluateQuality(output,caseId):profile==="suite"?ok&&scenario.check(output):null,
   itlChunkP50Ms:chunkIntervals.length?[...chunkIntervals].sort((a,b)=>a-b)[Math.floor((chunkIntervals.length-1)*.5)]:null,
   chunkCount:contentChunks,tokenSource,
   errorCategory:ok?null:error?"upstream-stream-or-payload-error":"empty-output"};
 }catch(e){return {...base,e2eMs:elapsed(start),errorCategory:category(base.status,e)};}
}
