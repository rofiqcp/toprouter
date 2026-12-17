import {describe,it,expect,vi,beforeEach} from "vitest";
vi.mock("../../open-sse/utils/proxyFetch.js",()=>({proxyAwareFetch:vi.fn()}));
import {proxyAwareFetch} from "../../open-sse/utils/proxyFetch.js";
import {getUsageForProvider} from "../../open-sse/services/usage.js";
const json=(body,status=200)=>new Response(JSON.stringify(body),{status,headers:{"Content-Type":"application/json"}});
beforeEach(()=>vi.mocked(proxyAwareFetch).mockReset());
describe("DeepRelay quota",()=>{
 it("reports wallet and spend from the separate documented lanes",async()=>{
  vi.mocked(proxyAwareFetch).mockResolvedValueOnce(json({balance_dollars:4.45,burn_cents_per_hour:25})).mockResolvedValueOnce(json({data:[{cost_cents:20,bucket_start:"2026-11-01T00:00:00Z"}]}));
  const result=await getUsageForProvider({provider:"deeprelay",apiKey:"test"});
  expect(result.quotas["Balance ($)"].total).toBe(4.45);
  expect(result.quotas["Burn rate ($/h)"].used).toBe(.25);
  expect(result.quotas["Spend (30d)"].used).toBe(.2);
 });
 it("preserves wallet if spend unavailable",async()=>{
  vi.mocked(proxyAwareFetch).mockResolvedValueOnce(json({balance_cents:100})).mockRejectedValueOnce(new Error("unavailable"));
  const result=await getUsageForProvider({provider:"deeprelay",apiKey:"test"});
  expect(result.quotas["Balance ($)"].total).toBe(1);
  expect(result.quotas["Spend (30d)"]).toBeUndefined();
 });
 it("reports missing billing scope",async()=>{
  vi.mocked(proxyAwareFetch).mockResolvedValueOnce(json({error:{code:"insufficient_scope"}},403));
  expect((await getUsageForProvider({provider:"deeprelay",apiKey:"test"})).message).toMatch(/billing:read/);
 });
 it("does not make requests without a key",async()=>{
  expect((await getUsageForProvider({provider:"deeprelay"})).message).toMatch(/not available/);
  expect(proxyAwareFetch).not.toHaveBeenCalled();
 });
});
