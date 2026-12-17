import { setTimeout as delay } from "node:timers/promises";
import { enqueueCombo,claimCombo,releaseCombo,renewAdmission } from "../../lib/db/repos/admissionRepo.js";
import { leaseLifecycle } from "./admissionLifecycle.js";

function queueError(code,comboName){
  return Response.json({error:{code,message:code==="combo_queue_full"?"Combo queue is full":"Combo queue wait expired"}},
    {status:503,headers:{"Retry-After":"10","X-TopRouter-Queue":comboName}});
}
export async function withDistributedCombo({comboName,limits,signal,run}){
  signal?.throwIfAborted();
  const ticket=await enqueueCombo("combo:"+comboName,limits);
  if(!ticket.lease)return queueError(ticket.reason,comboName);
  const lease=ticket.lease;
  let lifecycle;
  try{
    let state=ticket;
    while(!state.allowed){
      if(!state.waiting || Date.now()>=ticket.deadline)return queueError("combo_queue_timeout",comboName);
      await delay(Math.min(200,Math.max(1,ticket.deadline-Date.now())),undefined,{signal});
      state=await claimCombo(lease,limits);
    }
    signal?.throwIfAborted();
    lifecycle=leaseLifecycle({signal,renew:()=>renewAdmission(lease),finish:()=>releaseCombo(lease)});
    return lifecycle.wrap(await run(lifecycle.signal));
  }catch(error){
    if(lifecycle)await lifecycle.close(false);
    throw error;
  }finally{
    if(!lifecycle)await releaseCombo(lease);
  }
}
