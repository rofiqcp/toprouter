import { describe,it,expect } from "vitest";
import { isolatedPg } from "../helpers/isolatedPg.js";
import { normalizeQuota } from "@/lib/auth/keyPolicy.js";
import { admissionPeriods,reserveAdmission,recordAdmissionUsage,settleAdmission,getAdmissionSummary } from "@/lib/db/repos/admissionRepo.js";
import { getDatabase } from "@/lib/db/driver.js";
import { withTransaction } from "@/lib/db/queryResults.js";
isolatedPg();
describe("period budgets",()=>{
 it("validates independent token and monetary reservations",()=>{
   expect(normalizeQuota({weeklyBudgetMicros:100,reserveMicros:10,monthlyTokenBudget:1000,reserveTokens:200})).toMatchObject({weeklyBudgetMicros:100,monthlyTokenBudget:1000});
   expect(()=>normalizeQuota({weeklyTokenBudget:100,reserveTokens:101})).toThrow();
   expect(()=>normalizeQuota({monthlyBudgetMicros:100})).toThrow();
 });
 it("uses Monday and calendar month UTC boundaries",()=>{
   const p=admissionPeriods(Date.parse("2026-12-18T10:00:00Z"));
   expect(p.map(x=>new Date(x.start).toISOString())).toEqual(["2026-12-18T00:00:00.000Z","2026-12-14T00:00:00.000Z","2026-12-01T00:00:00.000Z"]);
 });
 it("reserves concurrent tokens, settles actual, and enforces weekly and monthly budgets",async()=>{
   const db=await getDatabase(), now=Date.parse("2026-12-18T10:00:00Z"), q={weeklyTokenBudget:100,monthlyBudgetMicros:100,reserveTokens:60,reserveMicros:50};
   const first=await reserveAdmission("key:period",q,now);expect(first.allowed).toBe(true);
   expect((await reserveAdmission("key:period",q,now)).reason).toBe("weekly_tokens");
   await withTransaction(db,tx=>recordAdmissionUsage(tx,first.lease,25,20));
   await settleAdmission(first.lease,true,now+1000);
   const summary=await getAdmissionSummary("key:period",now);
   expect(summary.periods.weekly.chargedTokens).toBe(20);expect(summary.periods.monthly.chargedMicros).toBe(25);
   const second=await reserveAdmission("key:period",q,now+2000);expect(second.allowed).toBe(true);
   await settleAdmission(second.lease,false,now+3000);
   expect((await reserveAdmission("key:period",q,now+4000)).reason).toBe("weekly_tokens");
   expect((await reserveAdmission("key:period",q,Date.parse("2026-12-21T00:00:00Z"))).reason).toBe("monthly_budget");
   expect((await reserveAdmission("key:period",q,Date.parse("2027-01-01T00:00:00Z"))).allowed).toBe(true);
 });
});
