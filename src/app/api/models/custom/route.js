import { NextResponse } from "next/server";
import { getCustomModels, addCustomModel, deleteCustomModel } from "@/models";
import { CAPACITY_META, isSttTransport } from "@/shared/constants/models";

import { validateTokenLimits, reportedTokenLimits } from "open-sse/providers/tokenLimits.js";

export const dynamic = "force-dynamic";

// Whitelist capability keys to boolean values — ignore anything else
function sanitizeCaps(caps) {
  if (!caps || typeof caps !== "object") return null;
  const clean = {};
  for (const key of Object.keys(CAPACITY_META)) {
    if (typeof caps[key] === "boolean") clean[key] = caps[key];
  }
  return Object.keys(clean).length ? clean : null;
}

// GET /api/models/custom - List all custom models
export async function GET() {
  try {
    const models = await getCustomModels();
    return NextResponse.json({ models });
  } catch (error) {
    console.log("Error fetching custom models:", error);
    return NextResponse.json({ error: "Failed to fetch custom models" }, { status: 500 });
  }
}

// Accepted STT transport markers live in the shared whitelist
// (src/shared/constants/models STT_TRANSPORT_META) — the dashboard transport
// select and this validator must agree on one set.
function sanitizeTransport(transport, type) {
  if (type !== "stt" || !isSttTransport(transport)) return null;
  return transport.trim();
}

function sanitizeUpstreamModelId(upstreamModelId) {
  if (typeof upstreamModelId !== "string") return null;
  const trimmed = upstreamModelId.trim();
  if (!trimmed || trimmed.length > 256 || /[\r\n\0]/.test(trimmed)) return null;
  return trimmed;
}

// POST /api/models/custom - Add custom model
export async function POST(request) {
  try {
    const body = await request.json();
    const { providerAlias, id, type, name, caps, transport, upstreamModelId } = body;
    let tokenLimits;
    try { tokenLimits = validateTokenLimits(body.tokenLimits); } catch (error) { return NextResponse.json({ error: error.message }, { status: 400 }); }
    if (!providerAlias) {
      return NextResponse.json({ error: "providerAlias required" }, { status: 400 });
    }

    // Bulk import: { providerAlias, models: [{ id, name, type, caps }, ...] }
    if (Array.isArray(body.models)) {
      const models = body.models.slice(0, 1000);
      try { for (const model of models) validateTokenLimits(model?.tokenLimits); } catch (error) { return NextResponse.json({ error: error.message }, { status: 400 }); }
      let added = 0;
      let skipped = 0;
      for (const model of models) {
        const modelId = model?.id || model?.name;
        if (!modelId) {
          skipped += 1;
          continue;
        }
        const cleanCaps = sanitizeCaps(model?.caps);
        const cleanTransport = sanitizeTransport(model?.transport, model?.type || "llm");
        const cleanUpstreamModelId = sanitizeUpstreamModelId(model?.upstreamModelId);
        const wasAdded = await addCustomModel({
          providerAlias,
          id: modelId,
          type: model?.type || "llm",
          name: model?.name || modelId,
          tokenLimits: validateTokenLimits(model?.tokenLimits),
          reportedTokenLimits: reportedTokenLimits(model?.reportedTokenLimits || model),
          ...(cleanCaps ? { caps: cleanCaps } : {}),
          ...(cleanTransport ? { transport: cleanTransport } : {}),
          ...(cleanUpstreamModelId ? { upstreamModelId: cleanUpstreamModelId } : {}),
        });
        if (wasAdded) added += 1;
        else skipped += 1;
      }
      return NextResponse.json({ success: true, total: models.length, added, skipped });
    }

    if (!id) {
      return NextResponse.json({ error: "id required" }, { status: 400 });
    }
    const cleanCaps = sanitizeCaps(caps);
    const cleanTransport = sanitizeTransport(transport, type || "llm");
    const cleanUpstreamModelId = sanitizeUpstreamModelId(upstreamModelId);
    const added = await addCustomModel({ providerAlias, id, type: type || "llm", name, tokenLimits, reportedTokenLimits: reportedTokenLimits(body.reportedTokenLimits || body), ...(cleanCaps ? { caps: cleanCaps } : {}), ...(cleanTransport ? { transport: cleanTransport } : {}), ...(cleanUpstreamModelId ? { upstreamModelId: cleanUpstreamModelId } : {}) });
    return NextResponse.json({ success: true, added });
  } catch (error) {
    console.log("Error adding custom model:", error);
    return NextResponse.json({ error: "Failed to add custom model" }, { status: 500 });
  }
}

// DELETE /api/models/custom?providerAlias=xxx[&id=yyy&type=zzz]
// Without id, deletes all custom models for the providerAlias (optionally filtered by type).
export async function DELETE(request) {
  try {
    const { searchParams } = new URL(request.url);
    const providerAlias = searchParams.get("providerAlias");
    const id = searchParams.get("id");
    const type = searchParams.get("type") || "llm";
    if (!providerAlias) {
      return NextResponse.json({ error: "providerAlias required" }, { status: 400 });
    }

    if (!id) {
      const all = await getCustomModels();
      const matches = all.filter((model) =>
        model?.providerAlias === providerAlias &&
        (model?.kind || model?.type || "llm") === type
      );
      for (const model of matches) {
        await deleteCustomModel({ providerAlias, id: model.id, type });
      }
      return NextResponse.json({ success: true, deleted: matches.length });
    }

    await deleteCustomModel({ providerAlias, id, type });
    return NextResponse.json({ success: true, deleted: 1 });
  } catch (error) {
    console.log("Error deleting custom model:", error);
    return NextResponse.json({ error: "Failed to delete custom model" }, { status: 500 });
  }
}
