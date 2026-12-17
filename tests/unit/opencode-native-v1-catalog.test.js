import { describe, expect, it, vi, beforeEach } from "vitest";
const f = vi.hoisted(() => ({
  catalog: vi.fn(), connections: vi.fn(), custom: vi.fn(async () => []), aliases: vi.fn(async () => ({})),
}));
vi.mock("open-sse/services/opencodeFreeCatalog.js", () => ({getOpenCodeFreeCatalog:f.catalog}));
vi.mock("@/lib/localDb", () => ({
  getProviderConnections:f.connections,getCombos:vi.fn(async()=>[]),getCustomModels:f.custom,getModelAliases:f.aliases,
}));
vi.mock("@/lib/disabledModelsDb", () => ({getDisabledModels:vi.fn(async()=>({oc:["big-pickle"]}))}));
const {buildModelsList} = await import("../../src/app/api/v1/models/route.js");
const available = {models:[{id:"deepseek-v4.1-flash-free",kind:"llm"},{id:"big-pickle",kind:"llm"}],stale:false};
const oc = list => list.filter(m=>m.id.startsWith("oc/"));
beforeEach(()=>{
  f.catalog.mockReset().mockResolvedValue(available);
  f.connections.mockReset().mockResolvedValue([{id:"fixture",provider:"opencode",isActive:true,providerSpecificData:{enabledModels:["deepseek-v4.1-flash-free","inkling-2-small-free","big-pickle"]}}]);
  f.custom.mockResolvedValue([{providerAlias:"oc",id:"retired-custom",type:"llm"}]);
  f.aliases.mockResolvedValue({retired:"oc/inkling-2-small-free"});
});
describe("OpenCode native gateway catalog",()=>{
  it("publishes only current enabled CLI models, never retired, aliased or disabled models",async()=>{
    const models=oc(await buildModelsList(["llm"]));
    expect(models.map(m=>m.id)).toEqual(["oc/deepseek-v4.1-flash-free"]);
    expect(models[0].capabilities).toMatchObject({vision:false,tools:false,audioInput:false,videoInput:false});
  });
  it("still uses the native catalog when no persisted connections exist",async()=>{
    f.connections.mockResolvedValue([]);
    expect(oc(await buildModelsList(["llm"])).map(m=>m.id)).toEqual(["oc/deepseek-v4.1-flash-free"]);
  });
  it("never advertises unavailable native models when CLI discovery fails",async()=>{
    f.catalog.mockRejectedValue(Error("offline"));
    expect(oc(await buildModelsList(["llm"]))).toEqual([]);
  });
  it("never advertises stale native models as callable",async()=>{
    f.catalog.mockResolvedValue({...available,stale:true});
    expect(oc(await buildModelsList(["llm"]))).toEqual([]);
  });
});
