import {modelAdminAuth,modelMutationAllowed,privateHeaders} from "@/lib/models/modelAuth";
import { NextResponse } from "next/server";
import { pingModelByKind } from "./ping";
import { getOpenCodeFreeCatalog } from "open-sse/services/opencodeFreeCatalog.js";
import { openCodeProbeCooldown, recordOpenCodeProbeResult, classifyOpenCodeProbeResult } from "open-sse/services/opencodeProbeGuard.js";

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
      const guard = openCodeProbeCooldown();
      if (guard.blocked) return NextResponse.json({
        ok: false, accessed: false, replied: false, status: null,
        source: "toprouter_guard", classification: "LOCAL_COOLDOWN",
        note: "Not sent to OpenCode",
        error: "TopRouter paused the diagnostic after an earlier upstream rate limit. This model was not tested.",
        retryAfterMs: guard.remainingMs,
      }, { headers: { "Cache-Control": "no-store" } });
    }
    const result = await pingModelByKind(model, kind || "llm", undefined, maxOutputTokens);
    if (isOpenCodeFree) {
      recordOpenCodeProbeResult(result);
      result.classification = classifyOpenCodeProbeResult(result);
    }
    return NextResponse.json(result);
  } catch (err) {
    return NextResponse.json({ ok: false, error: err.message }, { status: 500 });
  }
}
