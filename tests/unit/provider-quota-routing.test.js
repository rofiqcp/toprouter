import { describe,it,expect,vi,beforeEach } from "vitest";
const mocks=vi.hoisted(()=>({connections:vi.fn(),settings:vi.fn(),snapshots:vi.fn()}));
vi.mock("@/lib/localDb",()=>({getProviderConnections:mocks.connections,getSettings:mocks.settings,getProxyPools:vi.fn(),validateApiKey:vi.fn(),updateProviderConnection:vi.fn()}));
vi.mock("@/lib/network/connectionProxy",()=>({resolveConnectionProxyConfig:async()=>({}),pickProxyPoolId:vi.fn()}));
vi.mock("@/shared/constants/providers.js",()=>({AI_PROVIDERS:{},resolveProviderId:p=>p}));
vi.mock("@/lib/db/repos/providerQuotaRepo.js",()=>({getProviderQuotaSnapshots:mocks.snapshots}));
vi.mock("@/sse/services/antigravityQuota.js",()=>({getAntigravityQuotaCache:()=>new Map()}));
vi.mock("@/sse/services/intelligentRouting.js",()=>({warmHistoricalRoutingHealth:async()=>{},chooseRoutingAccount:({legacy})=>({selected:legacy,recommended:legacy.id,baseline:legacy.id,snapshots:[]})}));
vi.mock("@/sse/utils/logger.js",()=>({debug:vi.fn(),info:vi.fn(),warn:vi.fn()}));
import { getProviderCredentials } from "@/sse/services/auth.js";
import { normalizeProviderQuota } from "@/lib/quota/normalize.js";
const provider="fixture",model="model-a";
const connections=[{id:"a",priority:1,isActive:true},{id:"b",priority:2,isActive:true}];
const snapshot=(remaining,age=0)=>normalizeProviderQuota(provider,{quotas:{weekly:{remainingPercentage:remaining,resetAt:new Date(Date.now()+3600000).toISOString()}}},Date.now()-age);
describe("provider quota routing integration",()=>{
 beforeEach(()=>{
   vi.clearAllMocks();
   mocks.connections.mockResolvedValue(connections);
   mocks.settings.mockResolvedValue({providerStrategies:{fixture:{quotaRouting:{enabled:true,models:{"model-a":["weekly"]}}}}});
   mocks.snapshots.mockResolvedValue(new Map([["a",snapshot(0)],["b",snapshot(50)]]));
 });
 it("selects only accounts whose configured quota is available",async()=>{
   expect((await getProviderCredentials(provider,null,model)).connectionId).toBe("b");
 });
 it("does not block unrelated model or stale quota",async()=>{
   expect((await getProviderCredentials(provider,null,"model-b")).connectionId).toBe("a");
   mocks.snapshots.mockResolvedValue(new Map([["a",snapshot(0,300001)]]));
   expect((await getProviderCredentials(provider,null,model)).connectionId).toBe("a");
 });
 it("returns retry time when every applicable account is exhausted",async()=>{
   mocks.snapshots.mockResolvedValue(new Map([["a",snapshot(0)],["b",snapshot(0)]]));
   expect(await getProviderCredentials(provider,null,model)).toMatchObject({allRateLimited:true});
 });
 it("preserves existing routing when snapshot storage is unavailable",async()=>{
   mocks.snapshots.mockRejectedValue(new Error("unavailable"));
   expect((await getProviderCredentials(provider,null,model)).connectionId).toBe("a");
 });
});
