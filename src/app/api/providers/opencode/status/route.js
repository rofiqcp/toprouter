import { NextResponse } from "next/server";
import { modelAdminAuth, privateHeaders } from "@/lib/models/modelAuth";
import { getOpenCodeNativeStatus } from "open-sse/services/opencodeNativeStatus.js";

export async function GET() {
  const auth = await modelAdminAuth();
  if (!auth.allowed) return NextResponse.json({ error: "Dashboard login required" }, { status: auth.status, headers: privateHeaders });
  const native = await getOpenCodeNativeStatus();
  return NextResponse.json(native, { status: native.enabled && !native.connected ? 503 : 200, headers: privateHeaders });
}
