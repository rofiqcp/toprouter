import { NextResponse } from "next/server";
import { getModelAliases, setModelAlias, deleteModelAlias } from "@/models";

export const dynamic = "force-dynamic";

// GET /api/models/alias - Get all aliases
export async function GET() {
  try {
    const aliases = await getModelAliases();
    return NextResponse.json({ aliases });
  } catch (error) {
    console.log("Error fetching aliases:", error);
    return NextResponse.json({ error: "Failed to fetch aliases" }, { status: 500 });
  }
}

// PUT /api/models/alias - Set model alias
export async function PUT(request) {
  try {
    const body = await request.json();
    const { model, alias } = body;

    if (!model || !alias) {
      return NextResponse.json({ error: "Model and alias required" }, { status: 400 });
    }

    await setModelAlias(alias, model);

    return NextResponse.json({ success: true, model, alias });
  } catch (error) {
    console.log("Error updating alias:", error);
    return NextResponse.json({ error: "Failed to update alias" }, { status: 500 });
  }
}

// DELETE /api/models/alias?alias=xxx
// DELETE /api/models/alias?providerAlias=xxx[&providerId=yyy] - delete all aliases targeting a provider.
export async function DELETE(request) {
  try {
    const { searchParams } = new URL(request.url);
    const alias = searchParams.get("alias");
    const providerAlias = searchParams.get("providerAlias");
    const providerId = searchParams.get("providerId");

    if (alias) {
      await deleteModelAlias(alias);
      return NextResponse.json({ success: true, deleted: 1 });
    }

    if (providerAlias) {
      const aliases = await getModelAliases();
      const prefixes = [providerAlias + "/"];
      if (providerId && providerId !== providerAlias) prefixes.push(providerId + "/");
      const matches = Object.entries(aliases)
        .filter(([, model]) => typeof model === "string" && prefixes.some((prefix) => model.startsWith(prefix)))
        .map(([name]) => name);
      for (const name of matches) await deleteModelAlias(name);
      return NextResponse.json({ success: true, deleted: matches.length });
    }

    return NextResponse.json({ error: "alias or providerAlias required" }, { status: 400 });
  } catch (error) {
    console.log("Error deleting alias:", error);
    return NextResponse.json({ error: "Failed to delete alias" }, { status: 500 });
  }
}
