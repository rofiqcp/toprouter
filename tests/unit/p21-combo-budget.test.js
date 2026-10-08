import { describe, it, expect, beforeEach } from "vitest";
import { handleComboChat } from "../../open-sse/services/combo.js";
import {createRetryBudget,beginAttempt,budgetResponse,recordOutcome,rankComboModels,resetRoutingStateForTests} from "../../src/sse/services/intelligentRouting.js";

const log={info(){},warn(){}};
describe("P2.1 per-original-request budget and opt-in combo score",()=>{
 beforeEach(()=>resetRoutingStateForTests());
 it("terminates combo fallback when shared two-provider budget is spent", async()=>{
  const budget=createRetryBudget({maxAttempts:2,enforced:true});
  const called=[];
  const res=await handleComboChat({body:{messages:[{role:"user",content:"test"}]},
   models:["provider/one","provider/two","provider/three"],comboStrategy:"fallback",
   autoSwitch:false,log,retryBudget:budget,
   handleSingleModel:async (_,m)=>{
    const next=beginAttempt(budget);
    if(!next.allowed)return budgetResponse(budget);
    called.push(m);
    return new Response(JSON.stringify({error:{message:"rate limit"}}),{status:429});
   },
  });
  expect(called).toEqual(["provider/one","provider/two"]);
  expect(res.status).toBe(503);
  expect(res.headers.get("X-TopRouter-Retry-Budget-Exhausted")).toBe("1");
 });
 it("ranks faster model only after real minimum samples and ignores unknown models",()=>{
  const at=Date.now();
  const models=["p/slow","p/fast","p/unknown"];
  for(let i=0;i<6;i++){
   recordOutcome({provider:"p",model:"slow",connectionId:"conn-a",status:200,latencyMs:2100,ttftMs:700,timestamp:at+i});
   recordOutcome({provider:"p",model:"fast",connectionId:"conn-b",status:200,latencyMs:145,ttftMs:65,timestamp:at+i});
  }
  const ranked=rankComboModels(models,at+30);
  expect(ranked.enoughData).toBe(true);
  expect(ranked.recommended).toBe("p/fast");
  expect(ranked.ordered).toEqual(["p/fast","p/slow","p/unknown"]);
 });
 it("preserves old ordering when no real measurements exist",()=>{
  const models=["a/x","b/y","c/z"];
  const ranked=rankComboModels(models);
  expect(ranked.enoughData).toBe(false);
  expect(ranked.ordered).toEqual(models);
 });
});
