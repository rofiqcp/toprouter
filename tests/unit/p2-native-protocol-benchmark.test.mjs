import test from "node:test";
import assert from "node:assert/strict";
import {probeBenchmark} from "../../src/lib/models/benchmarkProbe.js";
import {aggregateSamples} from "../../src/lib/models/benchmarkMetrics.js";
import {createJob} from "../../src/lib/models/modelJobs.js";

const request=async({protocol,profile,reply,expectedUrl,checkPayload})=>{
 let url,body;
 const result=await probeBenchmark({model:"fixture/model-x",profile,protocol,
  headers:{"Content-Type":"application/json"},fetchImpl:async (target,opts)=>{
   url=target;body=JSON.parse(opts.body);
   return new Response(JSON.stringify(reply),{status:200,headers:{"content-type":"application/json"}});
  }});
 assert.ok(url.endsWith(expectedUrl),url);
 checkPayload?.(body);
 return result;
};
test("P2 native Anthropic Messages route/payload/usage and proper normalized outcome",async()=>{
 const result=await request({protocol:"anthropic",profile:"latency",
  expectedUrl:"/api/v1/messages",
  reply:{type:"message",content:[{type:"text",text:"READY"}],
   usage:{input_tokens:12,output_tokens:4}},
  checkPayload:x=>{assert.equal(x.max_tokens,64);assert.equal(x.messages[0].role,"user");}});
 assert.equal(result.ok,true);assert.equal(result.outputTokens,4);
 assert.equal(result.protocol,"anthropic");assert.equal(result.outputTps,null);
});
test("P2 native Gemini routed models and usage metadata",async()=>{
 const result=await request({protocol:"gemini",profile:"latency",
  expectedUrl:"/api/v1beta/models/fixture/model-x:generateContent",
  reply:{candidates:[{content:{parts:[{text:"READY"}]}}],usageMetadata:{promptTokenCount:9,candidatesTokenCount:2}},
  checkPayload:x=>{assert.equal(x.generationConfig.maxOutputTokens,64);assert.equal(x.contents[0].parts[0].text.length>0,true)}});
 assert.equal(result.ok,true);assert.equal(result.inputTokens,9);assert.equal(result.outputTokens,2);
});
test("P2 chat tool-calling uses a genuine function call, validates arguments without executing anything",async()=>{
 const tools=await request({protocol:"chat",profile:"tool",expectedUrl:"/api/v1/chat/completions",
  reply:{choices:[{message:{role:"assistant",content:null,tool_calls:[
   {type:"function",function:{name:"add",arguments:'{"a":2,"b":3}'}}]}}],
   usage:{prompt_tokens:24,completion_tokens:12}},
  checkPayload:x=>{assert.equal(x.tools[0].function.name,"add");assert.equal(x.tool_choice.function.name,"add")}});
 assert.equal(tools.ok,true);assert.equal(tools.qualityPass,true);assert.equal("rawResponse" in tools,false);
});
test("P2 wrong function arguments fail functional conformance",async()=>{
 const r=await request({protocol:"chat",profile:"tool",expectedUrl:"/api/v1/chat/completions",
  reply:{choices:[{message:{tool_calls:[{type:"function",function:{name:"add",arguments:'{"a":1,"b":1}'}}]}}]}});
 assert.equal(r.ok,false);assert.equal(r.qualityPass,false);
});
test("P2 unsupported native streaming and tools protocols rejected before network access",async()=>{
 await assert.rejects(()=>probeBenchmark({model:"fixture/a",profile:"streaming",protocol:"anthropic",
  fetchImpl:()=>{throw Error("must not fetch")}}),/streaming probe unavailable/);
 await assert.rejects(()=>probeBenchmark({model:"fixture/a",profile:"tool",protocol:"gemini",
  fetchImpl:()=>{throw Error("must not fetch")}}),/requires chat protocol/);
});
test("P2 nonstream tool score requires sufficient functional repeated evidence",()=>{
 const samples=Array.from({length:20},(_,i)=>({ok:i<18,httpStatus:i<18?200:503,
  qualityPass:i<17,e2eMs:1000,outputTokens:10}));
 const result=aggregateSamples(samples,{profile:"tool"});
 assert.equal(result.balanced.status,"ranked");
 assert.equal(result.qualityAccuracy,.85);
});
test("P2 job policy rejects risky native streaming and non-chat tools before any paid queue",async()=>{
 await assert.rejects(()=>createJob("benchmark-all",{allowPaid:true,profile:"streaming",protocol:"gemini"}),/streaming conformance/);
 await assert.rejects(()=>createJob("benchmark-all",{allowPaid:true,profile:"tool",protocol:"anthropic"}),/requires the Chat Completions/);
});
