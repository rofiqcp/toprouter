import {describe,it,expect} from "vitest";
import {connectionTestOutcome,policyBlockedModelResult} from "@/shared/utils/providerTestOutcome.js";
import {normalizeModelTestResult,normalizePersistedState} from "@/shared/utils/modelTestResult.js";
describe("Standard provider test outcomes",()=>{
 it("does not label a blocked OAuth account as success or credential failure",()=>expect(connectionTestOutcome({valid:false,blocked:true,classification:"POLICY_BLOCKED",error:"restricted"},true)).toEqual({state:"blocked",error:"restricted"}));
 it("requires an actual valid result",()=>{expect(connectionTestOutcome({valid:true},true).state).toBe("success");expect(connectionTestOutcome({valid:true},false).state).toBe("failed");expect(connectionTestOutcome({},true).state).toBe("failed")});
 it("does not accept an arbitrary blocked flag",()=>expect(connectionTestOutcome({blocked:true},true).state).toBe("failed"));
 it("retains policy-blocked model result without fake upstream HTTP status or reply",()=>{
   const r=normalizeModelTestResult(policyBlockedModelResult());
   expect(r).toMatchObject({ok:false,accessed:false,replied:false,status:null,classification:"POLICY_BLOCKED",source:"toprouter_guard"});
   expect(normalizePersistedState({order:["m"],results:{m:r}}).results.m).toEqual(r);
 });
});
