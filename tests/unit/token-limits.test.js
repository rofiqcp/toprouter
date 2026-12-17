import { describe, expect, it } from "vitest";
import { validateTokenLimits, reportedTokenLimits, applyModelTokenLimits, comboTokenLimits, publishTokenLimits } from "../../open-sse/providers/tokenLimits.js";
import { getCapabilitiesForModel } from "../../open-sse/providers/capabilities.js";
import { isolatedPg } from "../helpers/isolatedPg.js";
isolatedPg();

describe("token limit settings", () => {
  it("validates manual, Auto and partial limits", () => {
    expect(validateTokenLimits({contextWindow: 256000, maxOutput: null})).toEqual({contextWindow: 256000});
    expect(validateTokenLimits({contextWindow: null, maxOutput: null})).toBeNull();
    expect(validateTokenLimits(undefined)).toBeUndefined();
    for (const invalid of [{contextWindow: -1}, {maxOutput: "64k"}, {contextWindow: 10, maxOutput: 11}, {maxOutput: 1.2}]) {
      expect(() => validateTokenLimits(invalid)).toThrow();
    }
  });
  it("prioritizes verified manual values over live and imported metadata", () => {
    expect(reportedTokenLimits({context_length: 1000000, top_provider: {}, max_completion_tokens: 131072})).toEqual({contextWindow:1000000,maxOutput:131072});
    expect(applyModelTokenLimits({contextWindow:128000,maxOutput:64000},
      {reportedTokenLimits:{contextWindow:256000}, tokenLimits:{contextWindow:512000}},
      {contextWindow:1000000,maxOutput:131072})).toEqual({contextWindow:512000,maxOutput:131072});
    expect(applyModelTokenLimits({contextWindow:128000,maxOutput:64000}, {tokenLimits:{contextWindow:32000}})).toEqual({contextWindow:32000,maxOutput:32000});
  });
  it("uses independent minima through nested combos and caps manual ceilings", () => {
    const seats = {"p/a":{contextWindow:1000000,maxOutput:16000}, "p/b":{contextWindow:200000,maxOutput:64000}};
    const inner = {name:"inner", models:["p/a"], tokenLimits:{contextWindow:256000}};
    const outer = {name:"outer", models:["inner","p/b"], tokenLimits:{contextWindow:1000000,maxOutput:32000}};
    const map = new Map([["inner",inner],["outer",outer]]);
    const limits = comboTokenLimits(outer,map,s=>seats[s]);
    expect(limits).toEqual({contextWindow:200000,maxOutput:16000});
    expect(publishTokenLimits({id:"outer",capabilities:{tools:true}},limits)).toMatchObject({context_length:200000,max_completion_tokens:16000,capabilities:{contextWindow:200000,maxOutput:16000,tools:true}});
  });
  it("honors exact Nemotron OpenRouter free variant metadata", () => {
    expect(getCapabilitiesForModel("openrouter","nvidia/nemotron-3.5-super-vl:free")).toMatchObject({contextWindow:1000000,maxOutput:131072});
  });
  it("persists and resets limits in isolated PostgreSQL", async () => {
    const {createCombo, updateCombo, getComboById, addCustomModel, getCustomModels} = await import("@/lib/localDb");
    const c=await createCombo({name:"limits-test",models:["p/a"],tokenLimits:{contextWindow:200000,maxOutput:32000}});
    expect((await getComboById(c.id)).tokenLimits).toEqual({contextWindow:200000,maxOutput:32000});
    await updateCombo(c.id,{models:["p/b"]});
    expect((await getComboById(c.id)).tokenLimits.contextWindow).toBe(200000);
    await updateCombo(c.id,{tokenLimits:null});
    expect((await getComboById(c.id)).tokenLimits).toBeNull();
    await addCustomModel({providerAlias:"p",id:"a",tokenLimits:{contextWindow:512000}});
    await addCustomModel({providerAlias:"p",id:"a",name:"A",reportedTokenLimits:{contextWindow:1000000}});
    expect((await getCustomModels())[0]).toMatchObject({name:"A",tokenLimits:{contextWindow:512000},reportedTokenLimits:{contextWindow:1000000}});
    await addCustomModel({providerAlias:"p",id:"a",tokenLimits:null});
    expect((await getCustomModels())[0].tokenLimits).toBeNull();
  });
});

