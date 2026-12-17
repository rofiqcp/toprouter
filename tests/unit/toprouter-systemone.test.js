import {describe,it,expect,vi,afterEach} from "vitest";
import {handleSystemoneCore,validateSystemonePayload,buildSystemoneUrl} from "../../open-sse/handlers/systemoneCore.js";
import {PROVIDER_MEDIA} from "../../open-sse/providers/index.js";
import {getModelMeta} from "../../open-sse/config/providerModels.js";
const body={model:"nace/drex-max",state:"test",questions:{q:{type:"noul",instructions:"test"}}};
const credentials={apiKey:"fixture"};
afterEach(()=>vi.unstubAllGlobals());
describe("System One native transport",()=>{
 it.each([["nace","drex-max","https://console.nace.ai/v1/systemone"],["v1m","rev-latest","https://v1m.ir/v1/systemone"],["ollama","clef","https://ollama.com/v1/systemone"],["ollama-local","clef","http://localhost:11434/v1/systemone"]])("routes registered %s model",async(provider,model,url)=>{
   const fetch=vi.fn().mockResolvedValue(Response.json({answers:{q:{noul:.8}},usage:{input_tokens:3,output_tokens:2}}));vi.stubGlobal("fetch",fetch);
   const r=await handleSystemoneCore({body,modelInfo:{provider,model},credentials});
   expect(r.success).toBe(true);expect(r.usage).toEqual({prompt_tokens:3,completion_tokens:2});
   expect(fetch.mock.calls[0][0]).toBe(url);expect(JSON.parse(fetch.mock.calls[0][1].body).model).toBe(model);expect(fetch.mock.calls[0][1].redirect).toBe("error");
 });
 it("uses Cloudflare account and selector",async()=>{
  const fetch=vi.fn().mockResolvedValue(Response.json({result:{answers:{q:1}}}));vi.stubGlobal("fetch",fetch);
  const r=await handleSystemoneCore({body,modelInfo:{provider:"cloudflare-ai",model:"@cf/cloudflare/clef"},credentials:{...credentials,providerSpecificData:{accountId:"abc123"}}});
  expect(r.success).toBe(true);expect(await r.response.json()).toEqual({answers:{q:1}});
  expect(fetch.mock.calls[0][0]).toBe("https://api.cloudflare.com/client/v4/accounts/abc123/ai/run/@cf/cloudflare/clef");
  expect(JSON.parse(fetch.mock.calls[0][1].body).model).toBe("clef");
 });
 it("rejects missing keys and unsupported models before network",async()=>{
  const fetch=vi.fn();vi.stubGlobal("fetch",fetch);
  expect((await handleSystemoneCore({body,modelInfo:{provider:"nace",model:"drex-max"},credentials:{}})).status).toBe(401);
  expect((await handleSystemoneCore({body,modelInfo:{provider:"nace",model:"unknown"},credentials})).status).toBe(400);
  expect(fetch).not.toHaveBeenCalled();
 });
 it("requires fields for extraction and questions for decisions",()=>{
  expect(validateSystemonePayload({state:"x"},"cloudflare-ai","@cf/cloudflare/clairic")).toContain("fields");
  expect(validateSystemonePayload({state:"x",fields:{a:{}}},"cloudflare-ai","@cf/cloudflare/clairic")).toBeNull();
  expect(validateSystemonePayload({state:"x",fields:{a:{}}},"nace","drex-max")).toContain("questions");
 });
 it("cloud host overrides cannot redirect provider credentials",async()=>{
  const fetch=vi.fn().mockResolvedValue(Response.json({answers:{q:1}}));vi.stubGlobal("fetch",fetch);
  await handleSystemoneCore({body,modelInfo:{provider:"nace",model:"drex-max"},credentials:{...credentials,providerSpecificData:{baseUrl:"https://unrelated.example"}}});
  expect(fetch.mock.calls[0][0]).toBe("https://console.nace.ai/v1/systemone");
 });
 it("joins local Ollama path exactly once",()=>{
  expect(buildSystemoneUrl("http://localhost:11434/v1",PROVIDER_MEDIA["ollama-local"].systemoneConfig)).toBe("http://localhost:11434/v1/systemone");
  expect(getModelMeta("ollama-local","clef").kind).toBe("systemone");
 });
});
