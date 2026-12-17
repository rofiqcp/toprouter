import {describe,it,expect} from "vitest";
import {parseQuotaData,getRemainingPercentage} from "../../src/app/(dashboard)/dashboard/usage/components/ProviderLimits/utils.js";
describe("Gateway quota rendering",()=>{
 it("keeps a depleted wallet at zero instead of unlimited",()=>{
   const [row]=parseQuotaData("deeprelay",{quotas:{balance:{used:0,total:0,remainingPercentage:0,unlimited:false,unit:"USD"}}});
   expect(row).toMatchObject({remainingPercentage:0,unlimited:false,unit:"USD"});
   expect(getRemainingPercentage(row)).toBe(0);
 });
 it("preserves spend units and history window",()=>{
   const [row]=parseQuotaData("deeprelay",{quotas:{spend:{used:2.5,total:0,unlimited:true,unit:"USD",windowStart:"2026-11-01"}}});
   expect(row).toMatchObject({unlimited:true,unit:"USD",windowStart:"2026-11-01"});
 });
 it("preserves fractional remaining percentages",()=>{
   const [row]=parseQuotaData("synthetic",{quotas:{weekly:{used:15.77,total:100,remainingPercentage:84.23}}});
   expect(row.remainingPercentage).toBe(84.23);
 });
});
