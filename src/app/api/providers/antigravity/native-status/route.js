import { NextResponse } from "next/server";
import { modelAdminAuth, modelMutationAllowed, privateHeaders } from "@/lib/models/modelAuth";
import { getAntigravityNativeStatus, probeAntigravityNative } from "open-sse/services/antigravityNativeStatus.js";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const reply = (data, status = 200) => NextResponse.json(data, { status, headers: privateHeaders });

export async function GET() {
  const access = await modelAdminAuth();
  if (!access.allowed) return reply({ error: "Dashboard login required" }, access.status);
  return reply(await getAntigravityNativeStatus());
}

export async function POST(request) {
  if (!modelMutationAllowed(request)) return reply({ error: "Cross-site test blocked" }, 403);
  const access = await modelAdminAuth();
  if (!access.allowed) return reply({ error: "Dashboard login required" }, access.status);
  const body = await request.json().catch(() => null);
  if (typeof body?.model !== "string" || body.model.length > 128) return reply({ error: "Select a live CLI model" }, 400);
  return reply(await probeAntigravityNative(body.model));
}
