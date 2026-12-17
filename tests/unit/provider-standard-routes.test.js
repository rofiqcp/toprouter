import {beforeEach,describe,it,expect,vi} from "vitest";
const fx=vi.hoisted(()=>({ping:vi.fn(),connection:vi.fn(),auth:vi.fn(),origin:vi.fn()}));
vi.mock("@/lib/models/modelAuth",()=>({modelAdminAuth:fx.auth,modelMutationAllowed:fx.origin,privateHeaders:{"Cache-Control":"no-store"}}));
vi.mock("@/app/api/models/test/ping",()=>({pingModelByKind:fx.ping}));
vi.mock("@/app/api/providers/[id]/test/testUtils.js",()=>({testSingleConnection:fx.connection}));
vi.mock("open-sse/services/opencodeFreeCatalog.js",()=>({getOpenCodeFreeCatalog:vi.fn()}));
vi.mock("open-sse/services/opencodeProbeGuard.js",()=>({classifyOpenCodeProbeResult:vi.fn()}));
vi.mock("open-sse/services/opencodeNativeStatus.js",()=>({getOpenCodeNativeStatus:vi.fn()}));
import {POST as testModel} from "@/app/api/models/test/route.js";
import {POST as testConnection} from "@/app/api/providers/[id]/test/route.js";
const request=model=>new Request("http://localhost/api/models/test",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({model})});
beforeEach(()=>{
 vi.clearAllMocks();
 vi.stubEnv("ALLOW_UNOFFICIAL_ANTIGRAVITY_PROXY","false");
 fx.auth.mockResolvedValue({allowed:true});
 fx.origin.mockReturnValue(true);
});
describe("Standard provider test routes",()=>{
 it.each(["ag/gemini-4-hydrogen-low","antigravity/gemini-4-hydrogen-low"])("returns a policy result without claiming upstream inference: %s",async model=>{
  const res=await testModel(request(model));
  expect(res.status).toBe(200);
  expect(await res.json()).toMatchObject({ok:false,accessed:false,replied:false,status:null,classification:"POLICY_BLOCKED"});
  expect(fx.ping).not.toHaveBeenCalled();
 });
 it("keeps normal gateway testing for supported providers",async()=>{
  fx.ping.mockResolvedValue({ok:true,status:200,latencyMs:100});
  const res=await testModel(request("gemini/fixture"));
  expect((await res.json()).ok).toBe(true);
  expect(fx.ping).toHaveBeenCalledWith("gemini/fixture","llm",undefined,undefined);
 });
 it("requires dashboard authorization before any model test",async()=>{
  fx.auth.mockResolvedValueOnce({allowed:false,status:401});
  expect((await testModel(request("ag/fixture"))).status).toBe(401);
  expect(fx.ping).not.toHaveBeenCalled();
 });
 it("propagates a blocked account check without treating it as valid",async()=>{
  fx.connection.mockResolvedValueOnce({valid:false,blocked:true,classification:"POLICY_BLOCKED",error:"restricted"});
  const res=await testConnection(new Request("http://localhost/api/providers/fixture/test",{method:"POST"}),{params:Promise.resolve({id:"fixture"})});
  expect(await res.json()).toMatchObject({valid:false,blocked:true,classification:"POLICY_BLOCKED"});
  expect(fx.connection).toHaveBeenCalledWith("fixture");
 });
 it("does not change a valid normal account check",async()=>{
  fx.connection.mockResolvedValueOnce({valid:true});
  const res=await testConnection(new Request("http://localhost/api/providers/fixture/test",{method:"POST"}),{params:Promise.resolve({id:"fixture"})});
  expect(await res.json()).toMatchObject({valid:true,blocked:false});
 });
});
