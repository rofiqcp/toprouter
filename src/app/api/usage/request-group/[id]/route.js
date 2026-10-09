import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { getDashboardAuthSession } from "@/lib/auth/dashboardSession";
import { getSettings } from "@/lib/localDb";
import { getRequestGroupAttempts } from "@/lib/requestDetailsDb";

export const dynamic = "force-dynamic";
const HEADERS = { "Cache-Control": "private, no-store, max-age=0",
  "X-Content-Type-Options": "nosniff" };

/** P1 parent/child graph: only approved trace operators can inspect it. */
export async function GET(request, { params }) {
  try {
    if (process.env.ENABLE_TRACE_INSPECTION !== "true") {
      return NextResponse.json({ error: "Trace inspection disabled" }, { status: 403, headers: HEADERS });
    }
    const settings = await getSettings();
    if (settings.requireLogin === false) {
      return NextResponse.json({ error: "Enable dashboard login" }, { status: 403, headers: HEADERS });
    }
    const jar = await cookies();
    const session = await getDashboardAuthSession(jar.get("auth_token")?.value);
    if (!session?.authenticated) {
      return NextResponse.json({ error: "Login required" }, { status: 401, headers: HEADERS });
    }
    const email = String(session.oidcEmail || session.samlEmail || "").trim().toLowerCase();
    const allowed = (process.env.TRACE_VIEWER_EMAILS || "").split(",").map(v => v.trim().toLowerCase()).filter(Boolean);
    if (!(email ? allowed.includes(email) : !!settings.password && !session.oidc && !session.saml)) {
      return NextResponse.json({ error: "Not approved for request trace inspection" }, { status: 403, headers: HEADERS });
    }
    const { id } = await params;
    if (!/^group_[a-f0-9-]{36}$/i.test(id || "")) {
      return NextResponse.json({ error: "Invalid request group ID" }, { status: 400, headers: HEADERS });
    }
    const group = await getRequestGroupAttempts(id);
    console.info("[TRACE_AUDIT] request group inspected", { parentTraceId: id,
      actor: email || "password-session", at: new Date().toISOString() });
    return NextResponse.json({ parentTraceId: id, ...group }, { headers: HEADERS });
  } catch (error) {
    console.error("[TRACE_AUDIT] request group lookup failed:", error?.message);
    return NextResponse.json({ error: "Unable to read request group" }, { status: 500, headers: HEADERS });
  }
}
