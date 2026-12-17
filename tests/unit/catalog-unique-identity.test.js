import { firstRow } from "../../src/lib/db/queryResults.js";
import {describe,it,expect,vi} from "vitest";
import {isolatedPg} from "../helpers/isolatedPg.js";
isolatedPg();
describe("canonical catalog identity",()=>{
 it("collapses builtin aliases and custom node IDs without merging different providers",async()=>{
  const {modelDb,saveCatalog,saveCatalogTest,modelCatalog}=await import("../../src/lib/models/modelControl.js");
  const {createProviderNode}=await import("../../src/lib/db/repos/nodesRepo.js");
  await createProviderNode({id:"openai-compatible-chat-fixture",type:"openai-compatible",name:"Fixture",prefix:"or"});
  for(const provider of ["pol","pollinations","or","openai-compatible-chat-fixture","openrouter"])await saveCatalog({provider,model:"fixture/shared"});
  await saveCatalogTest("pollinations/fixture/shared",{ok:true,latencyMs:123});
  const data=await modelCatalog({q:"fixture/shared",limit:100});
  expect(data.total).toBe(3);
  expect(data.models.map(m=>m.id).sort()).toEqual(["openrouter/fixture/shared","or/fixture/shared","pol/fixture/shared"]);
  expect(data.models.find(m=>m.provider==="pol").latencyms).toBe(123);
  expect((await modelCatalog({provider:"pollinations",q:"fixture/shared"})).total).toBe(1);
  expect((await (await modelDb()).query("SELECT COUNT(*) AS n FROM modelcatalog").then(firstRow)).n).toBe("5");
 });
 it("keeps health, benchmark picker and selected benchmark requests consistent",async()=>{
  const {modelDb,saveCatalog,saveCatalogTest}=await import("../../src/lib/models/modelControl.js");
  const {createProviderConnection}=await import("../../src/lib/db/repos/connectionsRepo.js");
  const {benchmarkPicker}=await import("../../src/lib/models/benchmarkPicker.js");
  const {providerHealthSnapshot}=await import("../../src/lib/models/benchmarkProviderHealth.js");
  const {benchmarkPreflight}=await import("../../src/lib/models/benchmarkPreflight.js");
  const {resolveCatalogSelection}=await import("../../src/lib/models/catalogIdentity.js");
  await createProviderConnection({provider:"pollinations",authType:"apikey",name:"Synthetic fixture",isActive:true});
  for(const provider of ["pol","pollinations"])await saveCatalog({provider,model:"fixture-model"});
  await saveCatalogTest("pollinations/fixture-model",{ok:true,latencyMs:89});
  const picked=await benchmarkPicker({provider:"pollinations"});
  expect(picked.total).toBe(1);
  expect(picked.models[0].id).toBe("pol/fixture-model");
  expect(picked.models[0].latestTest.latencyMs).toBe(89);
  const health=await providerHealthSnapshot();
  expect(health.totals.models).toBe(1);
  expect(health.providers.filter(p=>p.provider==="pollinations")).toHaveLength(1);
  expect(health.providers[0].testedModels).toBe(1);
  const db=await modelDb();
  expect((await resolveCatalogSelection(db,["pollinations/fixture-model"]))[0].id).toBe("pol/fixture-model");
  await expect(resolveCatalogSelection(db,["pol/fixture-model","pollinations/fixture-model"])).rejects.toThrow(/duplicate/);
  await expect(benchmarkPreflight({modelIds:["pol/fixture-model","pollinations/fixture-model"]})).rejects.toThrow(/duplicate/);
 });
 it("uses stable integer pagination and conservatively preserves disabled duplicate rows",async()=>{
  const {modelDb,saveCatalog,modelCatalog}=await import("../../src/lib/models/modelControl.js");
  for(const provider of ["pol","pollinations"])await saveCatalog({provider,model:"fixture-a"});
  await saveCatalog({provider:"pol",model:"fixture-b"});
  const db=await modelDb();
  await db.query("UPDATE modelcatalog SET enabled=0 WHERE id=$1",["pollinations/fixture-a"]);
  const page=await modelCatalog({q:"fixture-",limit:1.8,offset:0.7,sort:"last-test"});
  expect(page.limit).toBe(1);expect(page.offset).toBe(0);expect(page.total).toBe(2);
  expect(page.models[0].enabled).toBe(0);
  expect((await modelCatalog({q:"fixture-",eligibleOnly:true})).models.map(m=>m.model)).toEqual(["fixture-b"]);
 });
 it("returns a consistent total and page in one native catalog statement, including an empty page",async()=>{
  const {modelDb,saveCatalog,saveCatalogTest,modelCatalog}=await import("../../src/lib/models/modelControl.js");
  for (const m of ["page-a","page-b","page-c"]) await saveCatalog({provider:"pol",model:m});
  await saveCatalog({provider:"pollinations",model:"page-a"});
  await saveCatalogTest("pol/page-a",{ok:true,latencyMs:50});
  await saveCatalogTest("pol/page-b",{ok:true,latencyMs:10});
  const db=await modelDb();
  const spy=vi.spyOn(db,"query");
  try {
   const page=await modelCatalog({provider:"pollinations",q:"page-",sort:"latency",limit:2,offset:0});
   expect(page.total).toBe(3);
   expect(page.models.map(m=>m.model)).toEqual(["page-b","page-a"]);
   expect(spy.mock.calls.filter(([sql])=>typeof sql==="string"&&sql.includes("WITH aliases(prefix")).length).toBe(1);
   spy.mockClear();
   const empty=await modelCatalog({provider:"pollinations",q:"page-",sort:"latency",limit:2,offset:99});
   expect(empty.total).toBe(3);
   expect(empty.models).toEqual([]);
   expect(spy.mock.calls.filter(([sql])=>typeof sql==="string"&&sql.includes("WITH aliases(prefix")).length).toBe(1);
  } finally { spy.mockRestore(); }
 });
});
