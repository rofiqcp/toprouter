import { getSettings } from "@/lib/localDb";
import { applyOutboundProxyEnv } from "@/lib/network/outboundProxy";

let initialized = false;

export async function ensureOutboundProxyInitialized() {
  if (process.env.TOPROUTER_PROCESS_ROLE === "frontend") return false;
  if (initialized) return true;

  try {
    const settings = await getSettings();
    applyOutboundProxyEnv(settings);
    initialized = true;
  } catch (error) {
    console.error("[ServerInit] Error initializing outbound proxy:", error);
  }

  return initialized;
}

// Defer init so HTTP server accepts connections first
if (!["phase-production-build","phase-export","phase-static"].includes(process.env.NEXT_PHASE)
    && process.env.TOPROUTER_PROCESS_ROLE !== "frontend") {
  setImmediate(() => {ensureOutboundProxyInitialized().catch(console.log);});
}

export default ensureOutboundProxyInitialized;
