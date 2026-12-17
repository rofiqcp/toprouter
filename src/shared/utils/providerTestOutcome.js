export function connectionTestOutcome(data, httpOk) {
  if (httpOk && data?.blocked === true && data?.classification === "POLICY_BLOCKED") return {state:"blocked",error:data.error || "Policy restricted"};
  if (httpOk && data?.valid === true) return {state:"success",error:null};
  return {state:"failed",error:data?.error || "Test failed"};
}
export function policyBlockedModelResult() {
  return {ok:false,accessed:false,replied:false,status:null,latencyMs:null,classification:"POLICY_BLOCKED",source:"toprouter_guard",error:"Consumer OAuth gateway testing is restricted; no upstream request was sent.",note:"Use an officially supported provider API connection for gateway inference."};
}
