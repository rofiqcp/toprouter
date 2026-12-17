import { describe,it,expect,vi } from "vitest";
import { normalizeKeyPolicy, decodeKeyPolicy } from "@/lib/auth/keyPolicy.js";
import { leaseLifecycle } from "@/sse/services/admissionLifecycle.js";
describe("gateway quota policy",()=>{
  it("keeps existing policy shape and accepts validated limits",()=>{
    expect(normalizeKeyPolicy(null)).toEqual({restricted:false,allow:[],expiresAt:null});
    const quota={requestsPerMinute:10,requestsPerDay:100,maxConcurrent:2,dailyBudgetMicros:1000000,reserveMicros:2000};
    expect(normalizeKeyPolicy({restricted:false,quota}).quota).toEqual(quota);
  });
  it("rejects invalid amounts and mismatched reservations",()=>{
    for(const quota of [{maxConcurrent:0},{requestsPerMinute:1.2},{dailyBudgetMicros:100},{dailyBudgetMicros:100,reserveMicros:101},{reserveMicros:1}])
      expect(()=>normalizeKeyPolicy({restricted:false,quota})).toThrow();
    expect(decodeKeyPolicy('{"restricted":false,"quota":{"maxConcurrent":0}}').restricted).toBe(true);
  });
  it("settles only once after response body completion",async()=>{
    const finish=vi.fn(async()=>{});
    const lifecycle=leaseLifecycle({renew:async()=>true,finish});
    const res=lifecycle.wrap(new Response("ok"));
    expect(await res.text()).toBe("ok");
    await lifecycle.close(false);
    expect(finish).toHaveBeenCalledExactlyOnceWith(true);
  });
  it("releases and cancels a streamed response",async()=>{
    const finish=vi.fn(async()=>{}),cancel=vi.fn();
    const lifecycle=leaseLifecycle({renew:async()=>true,finish});
    const res=lifecycle.wrap(new Response(new ReadableStream({pull(){},cancel})));
    await res.body.cancel();
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(finish).toHaveBeenCalledExactlyOnceWith(false);
  });
});
