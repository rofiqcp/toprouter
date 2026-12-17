import { describe,it,expect,vi,afterEach } from "vitest";
import { PROVIDERS } from "../../open-sse/providers/index.js";
import { getModelMeta,getModelSupportedFormats,getModelTargetFormat } from "../../open-sse/config/providerModels.js";
import { resolveTransport } from "../../open-sse/services/provider.js";
import { handleSystemoneCore } from "../../open-sse/handlers/systemoneCore.js";
afterEach(()=>vi.unstubAllGlobals());
describe("Official OpenCode Console API",()=>{
 it.each([["kimi-k3","openai","/openai/v1/chat/completions"],["gpt-6.2-sol","openai-responses","/openai/v1/responses"],["claude-sonnet-5-5","claude","/anthropic/v1/messages"]])("maps %s to native transport",(model,fmt,path)=>{
  expect(getModelTargetFormat("ocz",model)).toBe(fmt);
  expect(getModelSupportedFormats("ocz",model)).toEqual([fmt]);
  expect(resolveTransport("opencode-zen",fmt).baseUrl).toBe("https://opencode.ai/inference"+path);
 });
 it("does not include CLI-only free chat models or impersonation headers",()=>{
  expect(getModelMeta("opencode-zen","kimi-k3-free")).toBeNull();
  expect(PROVIDERS["opencode-zen"].headers).toBeUndefined();
  for(const t of PROVIDERS["opencode-zen"].transports) expect(t.auth.header).toBe("Authorization");
 });
 it("routes decision models by canonical provider ID",async()=>{
  const fetch=vi.fn().mockResolvedValue(Response.json({answers:{q:{noul:.5}}}));
  vi.stubGlobal("fetch",fetch);
  const r=await handleSystemoneCore({body:{state:"test",questions:{q:{type:"noul",instructions:"test"}}},modelInfo:{provider:"opencode-zen",model:"jev-1.14"},credentials:{apiKey:"fixture"}});
  expect(r.success).toBe(true);
  expect(fetch.mock.calls[0][0]).toBe("https://opencode.ai/inference/systemone/v1/systemone");
 });
});
