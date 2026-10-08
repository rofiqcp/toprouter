import { NextResponse } from "next/server";
import { getCustomModels, addCustomModel, deleteCustomModel } from "@/models";
import { CAPACITY_META } from "@/shared/constants/models";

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

// POST /api/models/custom - Add custom model
export async function POST(request) {
  try {
    const body = await request.json();
    const { providerAlias, id, type, name, caps } = body;
    if (!providerAlias) {
      return NextResponse.json({ error: "providerAlias required" }, { status: 400 });
    }

    // Bulk import: { providerAlias, models: [{ id, name, type, caps }, ...] }
    if (Array.isArray(body.models)) {
      const models = body.models.slice(0, 1000);
      let added = 0;
      let skipped = 0;
      for (const model of models) {
        const modelId = model?.id || model?.name;
        if (!modelId) {
          skipped += 1;
          continue;
        }
        const cleanCaps = sanitizeCaps(model?.caps);
        const wasAdded = await addCustomModel({
          providerAlias,
          id: modelId,
          type: model?.type || "llm",
          name: model?.name || modelId,
          ...(cleanCaps ? { caps: cleanCaps } : {}),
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
    const added = await addCustomModel({ providerAlias, id, type: type || "llm", name, ...(cleanCaps ? { caps: cleanCaps } : {}) });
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
