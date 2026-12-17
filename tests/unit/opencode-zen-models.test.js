import { describe, expect, it } from "vitest";
import { PROVIDER_MODELS, getModelSupportedFormats,getModelMeta } from "../../open-sse/config/providerModels.js";
import { PROVIDERS } from "../../open-sse/config/providers.js";
import { resolveTransport } from "../../open-sse/services/provider.js";
import { OpenCodeZenExecutor } from "../../open-sse/executors/opencode-zen.js";

const CHAT=["deepseek-v4.1-flash","deepseek-v4-pro","minimax-m3","glm-5.3","kimi-k3","kimi-k3.1-pro","qwen3.8-max"];
const RESPONSES=["gpt-6.2-astra","gpt-6.2-sol","gpt-6-astra","gpt-5.5","gpt-5.4-mini","grok-4.7","muse-spark-1.3"];
const CLAUDE=["claude-fable-5-2","claude-opus-5-5","claude-sonnet-5-5","claude-haiku-5-5","qwen3.8-flash","qwen3.6-plus"];
const endpoints={openai:"https://opencode.ai/inference/openai/v1/chat/completions","openai-responses":"https://opencode.ai/inference/openai/v1/responses",claude:"https://opencode.ai/inference/anthropic/v1/messages"};
describe("Official OpenCode Console registry and routing",()=>{
 it("contains unique current model IDs and keeps CLI-only free IDs out",()=>{
  const ids=(PROVIDER_MODELS.ocz||[]).map(m=>m.id);expect(new Set(ids).size).toBe(ids.length);
  for(const model of [...CHAT,...RESPONSES,...CLAUDE])expect(ids).toContain(model);
  for(const model of ["big-pickle","muse-spark-1.3-contributor-free","mimo-v2.6-flash-free"])expect(getModelMeta("ocz",model)).toBeNull();
 });
 it.each([["openai",CHAT],["openai-responses",RESPONSES],["claude",CLAUDE]])("assigns declared models to %s",(format,models)=>{
  for(const model of models)expect(getModelSupportedFormats("ocz",model)).toEqual([format]);
 });
 it("uses the official authenticated endpoints for each supported protocol",()=>{
  expect(new Set(PROVIDERS["opencode-zen"].transports.map(t=>t.format))).toEqual(new Set(Object.keys(endpoints)));
  for(const [format,url] of Object.entries(endpoints)){
   const t=resolveTransport("opencode-zen",format);
   expect(t.baseUrl).toBe(url);expect(t.auth.header).toBe("Authorization");expect(t.auth.scheme).toBe("bearer");
  }
 });
 it.each([["openai",CHAT],["openai-responses",RESPONSES],["claude",CLAUDE]])("does not send %s models to mismatched client endpoints",(format,models)=>{
  const ex=new OpenCodeZenExecutor();
  for(const model of models)for(const source of Object.keys(endpoints)){
   expect(ex.buildUrl(model,false,0,{runtimeTransport:{format:source}})).toBe(endpoints[format]);
  }
 });
 it("keeps non-chat decision models out of chat dispatch",async()=>{
  const ex=new OpenCodeZenExecutor();
  const r=await ex.execute({model:"jev-1.14",body:{messages:[{role:"user",content:"fixture"}]},credentials:{apiKey:"synthetic"}});
  expect(r.response.status).toBe(400);expect(r.url).toBeNull();
 });
 it("rejects an absent model rather than dispatching using a family guess",async()=>{
  const r=await new OpenCodeZenExecutor().execute({model:"fixture-not-listed",body:{messages:[]},credentials:{apiKey:"synthetic"}});
  expect(r.response.status).toBe(400);expect(r.url).toBeNull();
 });
});
