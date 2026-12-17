import { NextResponse } from "next/server";
import { getCombos, createCombo, getComboByName } from "@/lib/localDb";

import { validateTokenLimits } from "open-sse/providers/tokenLimits.js";
import { buildModelsList } from "../v1/models/route.js";

export const dynamic = "force-dynamic";

// Validate combo name: only a-z, A-Z, 0-9, -, _
const VALID_NAME_REGEX = /^[a-zA-Z0-9_.\-]+$/;

// GET /api/combos - Get all combos
export async function GET(request) {
  try {
    const combos = await getCombos();
    if (request && new URL(request.url).searchParams.get("limits") === "1") {
      const models = await buildModelsList(["llm"]);
      const limits = new Map(models.filter(m => m.owned_by === "combo").map(m => [m.id, { contextWindow: m.context_length, maxOutput: m.max_completion_tokens }]));
      return NextResponse.json({ combos: combos.map(c => ({ ...c, effectiveTokenLimits: limits.get(c.name) || null })) });
    }
    return NextResponse.json({ combos });
  } catch (error) {
    console.log("Error fetching combos:", error);
    return NextResponse.json({ error: "Failed to fetch combos" }, { status: 500 });
  }
}

// POST /api/combos - Create new combo
export async function POST(request) {
  try {
    const body = await request.json();
    const { name, models, kind } = body;
    let tokenLimits;
    try { tokenLimits = validateTokenLimits(body.tokenLimits); } catch (error) { return NextResponse.json({ error: error.message }, { status: 400 }); }

    if (!name) {
      return NextResponse.json({ error: "Name is required" }, { status: 400 });
    }

    // Validate name format
    if (!VALID_NAME_REGEX.test(name)) {
      return NextResponse.json({ error: "Name can only contain letters, numbers, -, _ and ." }, { status: 400 });
    }

    // Check if name already exists
    const existing = await getComboByName(name);
    if (existing) {
      return NextResponse.json({ error: "Combo name already exists" }, { status: 400 });
    }

    const combo = await createCombo({ name, models: models || [], kind: kind || null, tokenLimits });

    return NextResponse.json(combo, { status: 201 });
  } catch (error) {
    console.log("Error creating combo:", error);
    return NextResponse.json({ error: "Failed to create combo" }, { status: 500 });
  }
}
