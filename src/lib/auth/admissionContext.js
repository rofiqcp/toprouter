import { AsyncLocalStorage } from "node:async_hooks";
// Share across server bundles within a worker; never store bearer credentials here.
const symbol=Symbol.for("toprouter.admission.context.v1");
export const admissionContext=globalThis[symbol] ||= new AsyncLocalStorage();
export function trackAdmissionUsage(work) {
  const ctx=admissionContext.getStore();
  const promise=work(ctx?.lease);
  if(ctx?.pending){
    ctx.pending.add(promise);
    promise.then(()=>ctx.pending.delete(promise),()=>ctx.pending.delete(promise));
  }
  return promise;
}
