import {modelDb} from "./modelControl.js";
import {getPricingForModel} from "../db/repos/pricingRepo.js";
import {BENCH_PROFILES} from "./benchmarkMetrics.js";
export async function benchmarkPreflight(options={}){
 const profile=String(options.profile||"streaming");
 if(!BENCH_PROFILES[profile])throw Error("Unsupported benchmark profile");
 const protocol=String(options.protocol||"chat");
 if(!["chat","responses","anthropic","gemini"].includes(protocol))
  throw Error("Unsupported benchmark protocol");
 const models=Array.isArray(options.modelIds)?[...new Set(options.modelIds)]:[];
 const repeats=Math.max(5,Math.min(50,Number(options.repeats)||5));
 const cap=Math.max(16,Math.min(256,Number(options.maxOutputTokens)||BENCH_PROFILES[profile].maxOutputTokens));
 const n=Math.max(1,Math.min(12,Number(options.maxModels)||1)),db=await modelDb();
 let rows;
 if(models.length){
  if(models.length>12||models.some(x=>typeof x!=="string"||x.length>300||!x.includes("/")))
   throw Error("Malformed model shortlist");
  rows=await db.all("SELECT id,provider,model,kind,enabled,lastseen,lasttest,testok FROM modelcatalog WHERE id IN ("+models.map(()=>"?").join(",")+")",models);
  rows.sort((a,b)=>models.indexOf(a.id)-models.indexOf(b.id));
 }else rows=await db.all("SELECT id,provider,model,kind,enabled,lastseen,lasttest,testok FROM modelcatalog WHERE enabled=1 AND kind='llm' ORDER BY provider,model LIMIT ?",[n]);
 if(models.length&&rows.length!==models.length)throw Error("Some shortlisted models are absent");
 const today=Date.now(),items=[];
 for(const row of rows){
  const price=await getPricingForModel(row.provider,row.model).catch(()=>null);
  const input=Number(price?.input),output=Number(price?.output);
  const priced=price?.input!==undefined&&price?.output!==undefined&&
   Number.isFinite(input)&&Number.isFinite(output)&&input>=0&&output>=0;
  // 512 input tokens is a DOCUMENTED estimate, never a strict maximum.
  const prediction=priced?(512*input+cap*output)/1000000:null;
  const age=Date.parse(row.lastseen||"");
  const available=row.enabled===1||row.enabled===true;
  items.push({
   modelId:row.id,provider:row.provider,enabled:available,kind:row.kind,
   lastSeen:row.lastseen||null,stale:!Number.isFinite(age)||today-age>7*86400000,
   lastTest:row.lasttest||null,lastTestPassed:row.testok===null?null:!!row.testok,
   configuredUsdPerMillion:priced?{input,output}:null,
   estimatedUsdPerRequest:prediction===null?null:Number(prediction.toFixed(8)),
   estimatedUsdTotal:prediction===null?null:Number((prediction*repeats).toFixed(8)),
   compatible:available&&row.kind==="llm"&&!(profile==="tool"&&protocol!=="chat")&&
    !(profile==="streaming"&&["anthropic","gemini"].includes(protocol))
  });
 }
 const pricedItems=items.filter(x=>x.estimatedUsdTotal!==null);
 const estimate=pricedItems.reduce((a,b)=>a+b.estimatedUsdTotal,0);
 return {
  profile,protocol,repeats,maxOutputTokens:cap,selected:items.length,
  plannedRequests:repeats*items.length,
  pricedModels:pricedItems.length,unknownPriceModels:items.length-pricedItems.length,
  // Estimate assumes 512 input tokens, cannot guarantee provider billing.
  inputTokensAssumed:512,estimatedUsdConfiguredPrices:Math.round(estimate*1e8)/1e8,
  allCompatible:items.length>0&&items.every(x=>x.compatible),items,
  warnings:[
   "Configured prices are not provider invoices; estimate assumes 512 input tokens per request, not a hard input token cap.",
   ...(items.some(x=>!x.compatible)?["Some selected models are disabled, unsupported or are not LLMs."]:[]),
   ...(items.some(x=>x.stale)?["Some catalog entries are older than 7 days. Refresh the catalog before relying on availability."]:[]),
   ...(pricedItems.length!==items.length?["Some price cards are missing: USD cost cannot be bounded or reliably predicted."]:[])
  ]
 };
}
