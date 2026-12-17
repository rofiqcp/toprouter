import { beforeEach, describe, it, expect, vi } from "vitest";
const store = vi.hoisted(() => new Map());
vi.mock("@/lib/localDb", () => ({
  getModelTestState: vi.fn(async alias => store.get(alias) || null),
  setModelTestState: vi.fn(async (alias, state) => { store.set(alias, state); return state; }),
  deleteModelTestState: vi.fn(async alias => store.delete(alias)),
}));
import { GET, PUT, DELETE } from "@/app/api/models/test-state/route.js";
import { normalizePersistedState } from "@/shared/utils/modelTestResult.js";
const endpoint = "http://localhost/api/models/test-state";
function request(alias, method = "GET", state) {
  return new Request(endpoint + "?providerAlias=" + encodeURIComponent(alias), {
    method, ...(state ? { headers: { "Content-Type":"application/json" }, body: JSON.stringify({providerAlias:alias,...state}) } : {}),
  });
}
const native = {ok:true, classification:"NATIVE_REPLY",source:"official-local-cli",status:null,accessed:true,replied:true,latencyMs:8373,note:"Official CLI session only; gateway inference not verified."};
beforeEach(()=>store.clear());
describe("Antigravity model state API",()=>{
  it("retains native result source and classification across write/read/refresh",async()=>{
    const response=await PUT(request("ag-native","PUT",{order:["hydrogen"],results:{hydrogen:native},summary:{type:"test",total:1,completed:1,passed:1,failed:0}}));
    expect(response.status).toBe(200);
    const {state}=await (await GET(request("ag-native"))).json();
    expect(normalizePersistedState(state).results.hydrogen).toMatchObject(native);
    expect(state.summary).toMatchObject({passed:1,failed:0});
  });
  it("does not label a generic success as a verified native reply",async()=>{
    await PUT(request("ag-native","PUT",{order:["old"],results:{old:{ok:true,classification:"CALLABLE"}}}));
    expect((await (await GET(request("ag-native"))).json()).state.results.old.ok).toBe(false);
  });
  it("clears native checkpoints independently of gateway checkpoints",async()=>{
    await PUT(request("ag","PUT",{order:["old"],results:{old:{ok:false,classification:"ACCESS_DENIED"}}}));
    await PUT(request("ag-native","PUT",{order:["hydrogen"],results:{hydrogen:native}}));
    expect((await DELETE(request("ag-native","DELETE"))).status).toBe(200);
    expect((await (await GET(request("ag-native"))).json()).state).toBeNull();
    expect((await (await GET(request("ag"))).json()).state.results.old.classification).toBe("ACCESS_DENIED");
  });
});

it("persists a blocked gateway probe without counting an upstream failure",async()=>{
  const blocked={ok:false,classification:"POLICY_BLOCKED",source:"toprouter_guard",status:null,accessed:false,replied:false,error:"Policy restricted"};
  await PUT(request("ag","PUT",{order:["hydrogen"],results:{hydrogen:blocked},summary:{type:"test",total:1,completed:1,passed:0,failed:0,blocked:1}}));
  const {state}=await (await GET(request("ag"))).json();
  expect(state.results.hydrogen).toMatchObject(blocked);
  expect(state.summary).toMatchObject({passed:0,failed:0,blocked:1});
});
