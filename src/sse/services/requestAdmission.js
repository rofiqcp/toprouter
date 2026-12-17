import { admissionContext } from "../../lib/auth/admissionContext.js";
import { findStaticApiKey } from "../../lib/db/repos/apiKeysRepo.js";
import { keyPolicyActive } from "../../lib/auth/keyPolicy.js";
import { reserveAdmission,renewAdmission,settleAdmission } from "../../lib/db/repos/admissionRepo.js";
import { extractApiKey } from "./auth.js";
import { leaseLifecycle } from "./admissionLifecycle.js";

function rejected(status,reason,retryAfter){
  return Response.json({error:{type:"gateway_quota",code:reason,message:"Gateway admission denied: "+reason}},
    {status,headers:{"Cache-Control":"no-store",...(retryAfter?{"Retry-After":String(retryAfter)}:{})}});
}
export async function withRequestAdmission(request,run) {
  // Translated/native routes can delegate to another protected handler.
  if(admissionContext.getStore())return run(request);
  const key=extractApiKey(request);
  if(!key)return run(request);
  const record=await findStaticApiKey(key);
  if(!record)return run(request); // the existing authentication path handles OAuth/unknown credentials
  if(!record.isActive||!keyPolicyActive(record.policy))return rejected(401,"inactive_or_expired");
  const limits=record.policy.quota;
  if(!limits)return run(request);
  if(request.signal?.aborted)return rejected(499,"client_aborted");
  const result=await reserveAdmission("key:"+record.id,limits);
  if(!result.allowed)return rejected(429,result.reason,result.retryAfter);
  const ctx={lease:result.lease,pending:new Set()};
  const inContext=fn=>admissionContext.run(ctx,fn);
  const lifecycle=leaseLifecycle({
    signal:request.signal,
    renew:()=>renewAdmission(result.lease),
    finish:async success=>{
      await Promise.allSettled([...ctx.pending]);
      await settleAdmission(result.lease,success);
    },
    runInContext:inContext,
  });
  try{
    const scoped=new Request(request,{signal:lifecycle.signal});
    return lifecycle.wrap(await inContext(()=>run(scoped)));
  }catch(e){await lifecycle.close(false);throw e;}
}
