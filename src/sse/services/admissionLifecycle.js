// Keep a renewable lease until the real body terminates, including SSE.
export function leaseLifecycle({signal,renew,finish,runInContext=fn=>fn()}) {
  let done=false,settlement;
  const controller=new AbortController();
  const onAbort=()=>{controller.abort(signal?.reason);void close(false).catch(()=>{});};
  let timer;
  const close=success=>{
    if(done)return settlement;
    done=true;
    clearInterval(timer);
    signal?.removeEventListener("abort",onAbort);
    settlement=Promise.resolve().then(()=>runInContext(()=>finish(success)));
    return settlement;
  };
  timer=setInterval(async()=>{
    try{
      if(!done && !await renew())onAbort();
    }catch{if(!done)onAbort();}
  },30000);
  timer.unref?.();
  signal?.addEventListener("abort",onAbort,{once:true});
  if(signal?.aborted)onAbort();
  return {signal:controller.signal,close,wrap(response){
    if(!response?.body){void close(Boolean(response?.ok)).catch(()=>{});return response;}
    const reader=response.body.getReader();
    let finished=false;
    const cancel=()=>{void reader.cancel(controller.signal.reason).catch(()=>{});};
    controller.signal.addEventListener("abort",cancel,{once:true});
    if(controller.signal.aborted)cancel();
    const complete=async success=>{
      if(finished)return;
      finished=true;
      controller.signal.removeEventListener("abort",cancel);
      await close(success);
    };
    const body=new ReadableStream({
      async pull(c){
        try{
          const {done,value}=await runInContext(()=>reader.read());
          if(done){await complete(response.ok&&!controller.signal.aborted);c.close();}
          else c.enqueue(value);
        }catch(e){await complete(false).catch(()=>{});c.error(e);}
      },
      async cancel(reason){
        try{await runInContext(()=>reader.cancel(reason));}
        finally{await complete(false);}
      }
    });
    return new Response(body,{status:response.status,statusText:response.statusText,headers:response.headers});
  }};
}
