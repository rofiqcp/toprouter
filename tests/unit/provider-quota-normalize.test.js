import { describe,it,expect } from "vitest";
import { normalizeProviderQuota,quotaWindowDecision } from "@/lib/quota/normalize.js";
const now=Date.parse("2026-12-03T00:00:00Z");
const future=new Date(now+3600000).toISOString();
describe("normalized provider quota",()=>{
  it("normalizes percentage, token counts and time windows without inventing values",()=>{
    const s=normalizeProviderQuota("fixture",{quotas:{
      "session (5h)":{used:25,total:100,resetAt:future},
      "weekly":{remainingPercentage:15,resetAt:future},
      "monthly":{unlimited:true},
      "daily tokens":{used:400,total:1000,unit:"tokens"},
      "unknown":{total:0}
    }},now);
    expect(s.windows[0]).toMatchObject({window:"rolling",windowSeconds:18000,remainingPercent:75});
    expect(s.windows[1]).toMatchObject({window:"weekly",remainingPercent:15});
    expect(s.windows[2]).toMatchObject({window:"monthly",status:"unlimited",remainingPercent:null});
    expect(s.windows[3]).toMatchObject({window:"daily",unit:"tokens",remaining:600,remainingPercent:60});
    expect(s.windows[4]).toMatchObject({status:"unknown",remainingPercent:null});
  });
  it("only blocks explicit fresh windows with a future reset",()=>{
    const s=normalizeProviderQuota("fixture",{quotas:{
      weekly:{remainingPercentage:0,resetAt:future},
      unrelated:{remainingPercentage:0,resetAt:future},
      balance:{remainingPercentage:0},
      expired:{remainingPercentage:0,resetAt:now-1000}
    }},now);
    expect(quotaWindowDecision(s,["weekly"],now)).toMatchObject({blocked:true,retryAt:future});
    expect(quotaWindowDecision(s,["balance","expired"],now).blocked).toBe(false);
    expect(quotaWindowDecision(s,["other"],now).blocked).toBe(false);
    expect(quotaWindowDecision(s,["weekly"],now+300001).blocked).toBe(false);
    expect(quotaWindowDecision(s,["weekly"],now-1).blocked).toBe(false);
  });
  it("treats failed and unsupported providers as unavailable",()=>{
    for(const input of [null,{}, {message:"unavailable",quotas:{weekly:{remainingPercentage:0,resetAt:future}}}]){
      const s=normalizeProviderQuota("fixture",input,now);
      expect(s.source).toBe("unavailable");
      expect(quotaWindowDecision(s,["weekly"],now).blocked).toBe(false);
    }
  });
});
