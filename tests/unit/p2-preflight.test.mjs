import test from "node:test";
import assert from "node:assert/strict";
import {saveCatalog} from "../../src/lib/models/modelControl.js";
import {benchmarkPreflight} from "../../src/lib/models/benchmarkPreflight.js";

test("P2 preflight never performs paid requests, reports model selection and cost uncertainty",async()=>{
 const id=await saveCatalog({provider:"fictional-preflight-provider",model:"llm-1"});
 const result=await benchmarkPreflight({profile:"latency",maxModels:1,repeats:5,modelIds:[id]});
 assert.equal(result.plannedRequests,5);
 assert.equal(result.allCompatible,true);
 assert.equal(result.items[0].modelId,id);
 assert.equal(result.unknownPriceModels,1);
 assert.equal(result.items[0].estimatedUsdTotal,null);
 assert.ok(result.warnings.some(w=>w.includes("prices")));
});
test("P2 preflight rejects absent models and incompatible profile/protocol",async()=>{
 await assert.rejects(()=>benchmarkPreflight({modelIds:["fake/does-not-exist"]}),/absent/);
 const id=await saveCatalog({provider:"fictional-preflight-provider",model:"llm-2"});
 const result=await benchmarkPreflight({profile:"streaming",protocol:"anthropic",modelIds:[id]});
 assert.equal(result.allCompatible,false);
});
