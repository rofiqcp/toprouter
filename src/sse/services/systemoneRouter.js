import {createHash} from "node:crypto";
import {extractClientSessionId} from "open-sse/utils/sessionManager.js";
import {getKeyAccessContext,enforceKeyAccessResolved} from "./keyAccess.js";
import {getModelInfo} from "./model.js";
import {enforceKeyTarget} from "./keyPolicy.js";
import {getProviderCredentials} from "./auth.js";
import {getModelMeta} from "open-sse/config/providerModels.js";
import {handleSystemoneCore} from "open-sse/handlers/systemoneCore.js";
import {extractPromptState,buildChoiceCriteria} from "open-sse/services/systemoneRouter.js";
import {saveRequestUsage} from "@/lib/usageDb.js";
export function smartSessionOptions(request, body, apiKey, policy) {
  // Anonymous sessions are not shared across unrelated callers. Store a digest,
  // never a bearer credential or caller's raw session ID.
  const session = request?.headers && extractClientSessionId(Object.fromEntries(request.headers.entries()),body);
  return {
    sessionId: policy?.enabled && apiKey && session ? createHash("sha256").update(JSON.stringify([apiKey, session])).digest("hex") : null,
    sessionSticky: policy?.sessionSticky !== false,
    smartPolicy: ["strict","smart-switch","custom"].includes(policy?.smartPolicy) ? policy.smartPolicy : "strict",
    confidenceThreshold: typeof policy?.confidenceThreshold === "number" && Number.isFinite(policy.confidenceThreshold) ? Math.max(0,Math.min(1,policy.confidenceThreshold)) : undefined,
  };
}
export async function resolveSmartChoice({body,models,policy,signal,log,apiKey,request}){
  if(!policy?.enabled||typeof policy.routerModel!=="string"||!policy.routerModel||models.length<2||signal?.aborted)return null;
  const state=extractPromptState(body),criteria=buildChoiceCriteria(models);
  if(!state||Object.keys(criteria).length<2)return null;
  try{
    if (!request || await enforceKeyTarget(request,policy.routerModel)) return null;
    const info=await getModelInfo(policy.routerModel);
    if(await enforceKeyAccessResolved(await getKeyAccessContext(request),policy.routerModel,info?.provider,info?.model))return null;
    const meta=getModelMeta(info?.provider,info?.model);
    if(meta?.kind!=="systemone"||meta.payloadShape==="fields")return null;
    // External classification is a separately selected provider call.
    if(info.provider!=="ollama-local"&&policy.allowExternal!==true)return null;
    const credentials=await getProviderCredentials(info.provider,new Set(),info.model);
    if(!credentials||credentials.allRateLimited||signal?.aborted)return null;
    const result=await handleSystemoneCore({
      body:{model:info.model,state,questions:{route:{type:"choice",instructions:"Choose the most appropriate configured candidate for this user task.",criteria}}},
      modelInfo:info,credentials,log,signal,timeoutMs:4000,
    });
    if(!result.success)return null;
    if(result.usage)saveRequestUsage({provider:info.provider,model:info.model,connectionId:credentials.connectionId,apiKey,endpoint:"/internal/systemone-routing",tokens:{...result.usage,total_tokens:result.usage.prompt_tokens+result.usage.completion_tokens},status:"success"}).catch(()=>{});
    return await result.response.json();
  }catch{log?.debug?.("COMBO","System One classification unavailable; retaining fallback order");return null;}
}
