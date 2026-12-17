import {describe,it,expect} from "vitest";
import {build,toPricing} from "@/lib/modelCatalog/sync.js";
describe("synced list prices",()=>{
 it("rejects negative and incomplete pricing",()=>{
  expect(toPricing({input:-1,output:1})).toBeNull();
  expect(toPricing({input:0})).toBeNull();
 });
 it("preserves exact gateway and model identifiers, including free suffix",()=>{
  const {prices}=build({a:{models:{"vendor/model":{cost:{input:2,output:5}},"vendor/model:free":{cost:{input:0,output:0}}}},b:{models:{"vendor/model":{cost:{input:3,output:8}}}}},[]);
  expect(prices["a:vendor/model"].input).toBe(2);
  expect(prices["a:vendor/model:free"].input).toBe(0);
  expect(prices["b:vendor/model"].input).toBe(3);
  expect(prices["a:model"]).toBeUndefined();
 });
});
