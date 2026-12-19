import { getAdmissionSummary } from "@/lib/db/repos/admissionRepo.js";
import { NextResponse } from "next/server";
import { deleteApiKey, getApiKeyById, updateApiKey, rotateApiKey } from "@/lib/localDb";
import { validateKeyAccessInput } from "@/shared/utils/keyAccess.js";
import { validateKeyLimitInput } from "@/shared/utils/keyLimits.js";
import { API_KEY_NAME_MAX_LENGTH, API_KEY_NOTE_MAX_LENGTH } from "@/shared/constants/apiKeys.js";

// GET /api/keys/[id] - Get single key
export async function GET(request, { params }) {
  try {
    const { id } = await params;
    const key = await getApiKeyById(id);
    if (!key) {
      return NextResponse.json({ error: "Key not found" }, { status: 404 });
    }
    const usage = new URL(request.url).searchParams.get("includeUsage") === "1" ? await getAdmissionSummary("key:"+id) : undefined;
    return NextResponse.json({ key, usage }, {headers:{"Cache-Control":"no-store"}});
  } catch (error) {
    console.log("Error fetching key:", error);
    return NextResponse.json({ error: "Failed to fetch key" }, { status: 500 });
  }
}

// PUT /api/keys/[id] - Update key
export async function PUT(request, { params }) {
  try {
    const { id } = await params;
    const body = await request.json();
    const { isActive, policy, access, name, note } = body;

    const existing = await getApiKeyById(id);
    if (!existing) {
      return NextResponse.json({ error: "Key not found" }, { status: 404 });
    }

    const updateData = {};
    if (isActive !== undefined) updateData.isActive = isActive;
    if (policy !== undefined) updateData.policy = policy;
    if (name !== undefined) {
      if (typeof name !== "string" || !name.trim()) {
        return NextResponse.json({ error: "Name is required" }, { status: 400 });
      }
      const trimmed = name.trim();
      if (trimmed.length > API_KEY_NAME_MAX_LENGTH) {
        return NextResponse.json({ error: `Name must be ${API_KEY_NAME_MAX_LENGTH} characters or fewer` }, { status: 400 });
      }
      updateData.name = trimmed;
    }
    if (note !== undefined) {
      if (note !== null && typeof note !== "string") {
        return NextResponse.json({ error: "Note must be a string" }, { status: 400 });
      }
      const trimmed = (note || "").trim();
      if (trimmed.length > API_KEY_NOTE_MAX_LENGTH) {
        return NextResponse.json({ error: `Note must be ${API_KEY_NOTE_MAX_LENGTH} characters or fewer` }, { status: 400 });
      }
      updateData.note = trimmed || null;
    }
    if (access !== undefined) {
      const checked = validateKeyAccessInput(access);
      if (!checked.ok) return NextResponse.json({ error: checked.error }, { status: 400 });
      updateData.access = checked.value;
    }
    const limits = validateKeyLimitInput(body);
    if (!limits.ok) return NextResponse.json({ error: limits.error }, { status: 400 });
    Object.assign(updateData, limits.value);

    const updated = await updateApiKey(id, updateData);

    return NextResponse.json({ key: updated });
  } catch (error) {
    if (error instanceof TypeError) return NextResponse.json({ error: error.message }, { status: 400 });
    console.log("Error updating key:", error);
    return NextResponse.json({ error: "Failed to update key" }, { status: 500 });
  }
}

// DELETE /api/keys/[id] - Delete API key
export async function DELETE(request, { params }) {
  try {
    const { id } = await params;

    const deleted = await deleteApiKey(id);
    if (!deleted) {
      return NextResponse.json({ error: "Key not found" }, { status: 404 });
    }

    return NextResponse.json({ message: "Key deleted successfully" });
  } catch (error) {
    console.log("Error deleting key:", error);
    return NextResponse.json({ error: "Failed to delete key" }, { status: 500 });
  }
}

// POST /api/keys/[id]?action=rotate — explicit operator-controlled
// rotation. Old key stops working as soon as transaction commits.
export async function POST(request, { params }) {
  try {
    if (new URL(request.url).searchParams.get("action") !== "rotate")
      return NextResponse.json({ error: "Unknown key action" }, { status: 400 });
    const { id } = await params;
    const rotated = await rotateApiKey(id);
    if (!rotated) return NextResponse.json({ error: "Key not found" }, { status: 404 });
    return NextResponse.json({ key: rotated.key, id: rotated.id, maskedKey: rotated.maskedKey,
      warning: "Copy this key now. It will not be displayed again; the old key has been revoked." },
      { status: 200, headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("[api/keys] key rotation failed", error?.message);
    return NextResponse.json({ error: "Key rotation failed" }, { status: 500 });
  }
}
