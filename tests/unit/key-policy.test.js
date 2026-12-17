import { describe, it, expect, vi } from "vitest";
import { normalizeKeyPolicy, decodeKeyPolicy, keyPolicyAllows } from "@/lib/auth/keyPolicy.js";
const mocks=vi.hoisted(()=>({find:vi.fn(),model:vi.fn(),combo:vi.fn()}));
vi.mock("@/lib/db/repos/apiKeysRepo.js",()=>({findStaticApiKey:mocks.find}));
vi.mock("@/sse/services/auth.js",()=>({extractApiKey:r=>r.headers.get("x-api-key")}));
vi.mock("@/sse/services/model.js",()=>({getModelInfo:mocks.model,getComboModels:mocks.combo}));
vi.mock("@/shared/constants/providers.js",()=>({resolveProviderId:id=>id==="g"?"gemini":id}));
import { enforceKeyTarget } from "@/sse/services/keyPolicy.js";
const policy=normalizeKeyPolicy({restricted:true,allow:["model:openai/gpt-test","combo:TEST","provider:gemini"]});
const req=new Request("http://localhost/v1/chat/completions",{headers:{"x-api-key":"fixture"}});
describe("key target access",()=>{
  it("fails closed for corrupt policy or invalid target",()=>{
    expect(keyPolicyAllows(decodeKeyPolicy("{bad"),"model:openai/gpt-test")).toBe(false);
    expect(()=>normalizeKeyPolicy({restricted:true,allow:["*"]})).toThrow();
    expect(keyPolicyAllows(policy,"model:openai/GPT-test")).toBe(false);
  });
  it("enforces resolved models, not alias spelling, and exact combos",async()=>{
    mocks.find.mockResolvedValue({isActive:true,policy});
    mocks.combo.mockImplementation(async x=>x==="TEST"?["openai/gpt-other"]:null);
    mocks.model.mockImplementation(async x=>({provider:"openai",model:x==="alias"?"gpt-test":"gpt-other"}));
    expect(await enforceKeyTarget(req,"alias")).toBeNull();
    expect((await enforceKeyTarget(req,"openai/gpt-other")).status).toBe(403);
    expect(await enforceKeyTarget(req,"TEST")).toBeNull();
    expect(await enforceKeyTarget(req,"g","provider")).toBeNull();
    expect((await enforceKeyTarget(req,null,"exact")).status).toBe(403);
  });
  it("rejects expired and inactive keys even in optional-auth local mode",async()=>{
    mocks.find.mockResolvedValue({isActive:true,policy:{...policy,expiresAt:"2000-01-01T00:00:00.000Z"}});
    expect((await enforceKeyTarget(req,"TEST")).status).toBe(401);
    mocks.find.mockResolvedValue({isActive:false,policy});
    expect((await enforceKeyTarget(req,"TEST")).status).toBe(401);
  });
});
