import {describe,it,expect} from "vitest";
import {calculateCostFromTokens} from "../../open-sse/providers/pricing.js";
import {canonicalizeUsage} from "../../open-sse/utils/usageTracking.js";
describe("cost accounting",()=>{
 it("applies a tier to cache-inclusive prompt and honors zero cache rate",()=>{
  const p={input:1,output:2,cached:0,cache_creation:1.25,long_context:{threshold:100000,input:5,output:10,cached:0,cache_creation:6.25}};
  expect(calculateCostFromTokens({prompt_tokens:110000,cached_tokens:10000,completion_tokens:1000},p)).toBeCloseTo(.51);
 });
 it("charges one-hour cache separately without double-counting",()=>{
  const p={input:1,output:2,cache_creation:1.25};
  expect(calculateCostFromTokens({prompt_tokens:10000,cache_creation_input_tokens:8000,cache_creation_1h_input_tokens:3000},p)).toBeCloseTo(.01425);
  const usage=canonicalizeUsage({input_tokens:2000,cache_creation_input_tokens:8000,cache_creation:{ephemeral_1h_input_tokens:3000}});
  expect(usage.cache_creation_1h_input_tokens).toBe(3000);
 });
});
