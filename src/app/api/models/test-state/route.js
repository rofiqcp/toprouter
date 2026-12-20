import { NextResponse } from "next/server";
import {
  deleteModelTestState,
  getAllModelTestStates,
  getModelTestState,
  setModelTestState,
} from "@/lib/localDb";

export const dynamic = "force-dynamic";

const MAX_MODELS = 5000;
const MAX_TEXT = 12000;

function cleanProviderAlias(value) {
  if (typeof value !== "string") return "";
  return value.trim().slice(0, 512);
}

function cleanResult(value, providerAlias) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const latency = value.latencyMs == null ? Number.NaN : Number(value.latencyMs);
  const status = value.status == null ? Number.NaN : Number(value.status);
  const nativeOnly = providerAlias === "ag-native" && value.source === "official-local-cli";
  return {
    ok: value.ok === true && (providerAlias !== "ag-native" || (nativeOnly && value.classification === "NATIVE_REPLY")),
    latencyMs: Number.isFinite(latency) && latency >= 0 ? latency : null,
    status: Number.isInteger(status) && status >= 100 && status <= 599 ? status : null,
    accessed: value.accessed === true,
    replied: value.replied === true,
    error: typeof value.error === "string" ? value.error.slice(0, MAX_TEXT) : null,
    note: typeof value.note === "string" ? value.note.slice(0, MAX_TEXT) : null,
    classification: (nativeOnly ? ["NATIVE_REPLY","BUSY","MODEL_NOT_LISTED","TIMEOUT","CLI_ERROR","UNEXPECTED_REPLY"] : ["CALLABLE", "RATE_LIMITED", "DEPRECATED", "UNAVAILABLE", "INVALID_PAYLOAD", "ACCESS_DENIED", "INFERENCE_ERROR", "POLICY_BLOCKED"]).includes(value.classification)
      ? value.classification : null,
    source: nativeOnly ? "official-local-cli" : value.source === "toprouter_guard" ? "toprouter_guard" : null,
  };
}

function cleanSummary(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const allowedTypes = new Set(["test", "test-progress"]);
  const type = allowedTypes.has(value.type) ? value.type : null;
  if (!type) return null;
  const int = (input) => {
    const number = Number(input);
    return Number.isInteger(number) && number >= 0 ? Math.min(number, MAX_MODELS) : 0;
  };
  return {
    type,
    total: int(value.total),
    completed: int(value.completed),
    passed: int(value.passed),
    failed: int(value.failed),
    ...(value.blocked !== undefined ? { blocked: int(value.blocked) } : {}),
    stoppedByRateLimit: value.stoppedByRateLimit === true,
    testedAt: typeof value.testedAt === "string" ? value.testedAt.slice(0, 64) : null,
  };
}

function cleanState(body, providerAlias) {
  const order = [];
  const seen = new Set();
  for (const id of Array.isArray(body?.order) ? body.order : []) {
    if (typeof id !== "string") continue;
    const cleanId = id.slice(0, 1000);
    if (!cleanId || seen.has(cleanId)) continue;
    seen.add(cleanId);
    order.push(cleanId);
    if (order.length >= MAX_MODELS) break;
  }

  const results = {};
  const entries =
    body?.results && typeof body.results === "object" && !Array.isArray(body.results)
      ? Object.entries(body.results)
      : [];
  for (const [id, raw] of entries.slice(0, MAX_MODELS)) {
    if (!id) continue;
    const result = cleanResult(raw, providerAlias);
    if (result) results[id.slice(0, 1000)] = result;
  }
  return { order, results, summary: cleanSummary(body?.summary) };
}

// Saved model order per provider (fastest reply first), keyed by storage alias.
// The model pickers use it to list models in the same order as the provider page.
async function getAllOrders() {
  const states = await getAllModelTestStates();
  const orders = {};
  for (const [providerAlias, state] of Object.entries(states)) {
    if (Array.isArray(state?.order) && state.order.length > 0) orders[providerAlias] = state.order;
  }
  return orders;
}

export async function GET(request) {
  try {
    const params = new URL(request.url).searchParams;
    if (params.get("scope") === "orders") {
      return NextResponse.json(
        { orders: await getAllOrders() },
        { headers: { "Cache-Control": "no-store" } },
      );
    }
    const providerAlias = cleanProviderAlias(params.get("providerAlias"));
    if (!providerAlias) {
      return NextResponse.json({ error: "providerAlias required" }, { status: 400 });
    }
    const state = await getModelTestState(providerAlias);
    return NextResponse.json(
      { state },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    console.log("Error fetching model test state:", error);
    return NextResponse.json(
      { error: "Failed to fetch model test state" },
      { status: 500 },
    );
  }
}

export async function PUT(request) {
  try {
    const body = await request.json();
    const providerAlias = cleanProviderAlias(body?.providerAlias);
    if (!providerAlias) {
      return NextResponse.json({ error: "providerAlias required" }, { status: 400 });
    }
    const state = await setModelTestState(providerAlias, cleanState(body, providerAlias));
    return NextResponse.json({ success: true, state });
  } catch (error) {
    console.log("Error saving model test state:", error);
    return NextResponse.json(
      { error: "Failed to save model test state" },
      { status: 500 },
    );
  }
}

export async function DELETE(request) {
  try {
    const providerAlias = cleanProviderAlias(
      new URL(request.url).searchParams.get("providerAlias"),
    );
    if (!providerAlias) {
      return NextResponse.json({ error: "providerAlias required" }, { status: 400 });
    }
    await deleteModelTestState(providerAlias);
    return NextResponse.json({ success: true });
  } catch (error) {
    console.log("Error deleting model test state:", error);
    return NextResponse.json(
      { error: "Failed to delete model test state" },
      { status: 500 },
    );
  }
}
