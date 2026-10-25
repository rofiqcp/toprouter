import {modelAdminAuth,modelMutationAllowed,privateHeaders} from "@/lib/models/modelAuth";
import { NextResponse } from "next/server";
import { pingModelByKind } from "./ping";
import { getOpenCodeFreeCatalog } from "open-sse/services/opencodeFreeCatalog.js";
import { openCodeProbeCooldown, recordOpenCodeProbeResult, classifyOpenCodeProbeResult } from "open-sse/services/opencodeProbeGuard.js";
import { getOpenCodeNativeStatus } from "open-sse/services/opencodeNativeStatus.js";

// POST /api/models/test - Ping a single model via internal completions or embeddings
export async function POST(request) {
 if(!modelMutationAllowed(request))return NextResponse.json({error:"Cross-site model test blocked"},{status:403,headers:privateHeaders});
 const access=await modelAdminAuth();
 if(!access.allowed)return NextResponse.json({error:"Dashboard login required"},{status:access.status,headers:privateHeaders});
  try {
    const { model, kind, maxOutputTokens } = await request.json();
    if (!model) return NextResponse.json({ error: "Model required" }, { status: 400 });
    const modelText = typeof model === "string" ? model : "";
    const isOpenCodeFree = /^(oc|opencode)\//i.test(modelText);
    if (isOpenCodeFree) {
      const modelId = modelText.slice(modelText.indexOf("/") + 1).replace(/\([^()]+\)$/, "");
      let catalog;
      try {
        catalog = await getOpenCodeFreeCatalog();
      } catch {
        return NextResponse.json({ ok: false, accessed: false, replied: false, status: 503,
          error: "OpenCode live catalog unavailable; test was not sent." });
      }
      if (catalog.stale) {
        return NextResponse.json({ ok: false, accessed: false, replied: false, status: 503,
          error: "OpenCode catalog is stale; inference test withheld until refresh succeeds." });
      }
      const listed = catalog.models.find((m) => m.id === modelId);
      if (!listed) return NextResponse.json({ ok: false, accessed: false, replied: false, status: 410,
        error: "Model is absent from the current OpenCode Free catalog (retired or unavailable)." });
      if (listed.kind !== "llm") return NextResponse.json({ ok: false, accessed: false, replied: false, status: 400,
        error: "Model uses a non-chat endpoint; Chat Completions test is not supported." });
      const native = await getOpenCodeNativeStatus();
      if (native.enabled) {
        if (!native.connected || !native.ready) {
          return NextResponse.json({ ok: false, accessed: false, replied: false, status: null,
            classification: "BRIDGE_OFFLINE", source: "toprouter_guard",
            error: "OpenCode V2 local bridge is offline; no inference request was sent."
          }, { status: 503, headers: privateHeaders });
        }
        if (native.freeQuotaLimited) {
          return NextResponse.json({ ok: false, accessed: false, replied: false, status: null,
            source: "toprouter_guard", classification: "LOCAL_COOLDOWN",
            note: "Not sent upstream", retryAfterMs: native.retryAfterMs, retryAt: native.retryAt,
            error: "Official OpenCode Free account quota is exhausted; TopRouter did not send this test."
          }, { headers: privateHeaders });
        }
      } else {
        // Legacy direct transport only: retain the old safety guard for deployments
        // without the authenticated V2 bridge.
        const guard = openCodeProbeCooldown();
        if (guard.blocked) return NextResponse.json({
          ok: false, accessed: false, replied: false, status: null,
          source: "toprouter_guard", classification: "LOCAL_COOLDOWN",
          note: "Not sent to OpenCode",
          error: "Legacy OpenCode diagnostic cooldown active; this model was not tested.",
          retryAfterMs: guard.remainingMs,
        }, { headers: privateHeaders });
      }
    }
    const result = await pingModelByKind(model, kind || "llm", undefined, maxOutputTokens);
    if (isOpenCodeFree) {
      if (!process.env.OPENCODE_LOCAL_BRIDGE_URL) recordOpenCodeProbeResult(result);
      result.classification = classifyOpenCodeProbeResult(result);
    }
    return NextResponse.json(result);
  } catch (err) {
    return NextResponse.json({ ok: false, error: err.message }, { status: 500 });
  }
}
