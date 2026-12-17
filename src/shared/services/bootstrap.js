export function ensureAppBootstrap() {
  const phase=process.env.NEXT_PHASE;
  if (typeof window!=="undefined" || phase==="phase-production-build" || phase==="phase-export" || phase==="phase-static" ||
      process.env.TOPROUTER_PROCESS_ROLE==="frontend" || process.env.TOPROUTER_DISABLE_BOOTSTRAP==="true" || global.__appBootstrapped) return;
  global.__appBootstrapped=true;
  import("@/lib/network/initOutboundProxy").then(({ensureOutboundProxyInitialized})=>ensureOutboundProxyInitialized()).then(()=>import("./initializeApp.js")).then(({default:initializeApp})=>initializeApp()).catch(e=>{
    global.__appBootstrapped=false;
    console.error("[Bootstrap] init failed:",e.message);
  });
}
if (!process.env.TOPROUTER_PROCESS_ROLE) ensureAppBootstrap();
