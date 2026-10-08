import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { getSettings } from "@/lib/localDb";
import { getDashboardAuthSession } from "@/lib/auth/dashboardSession";
import { getRequestDetailById } from "@/lib/requestDetailsDb";
import { redactTracePayload } from "@/lib/observability/trace";

export const dynamic = "force-dynamic";
export const revalidate = 0;
const HEADERS = { "Cache-Control": "private, no-store, max-age=0", "X-Content-Type-Options": "nosniff" };

/**
 * Payload traces can contain user prompts, tool arguments and private output.
 * The ordinary list endpoint never returns them. This detail endpoint requires:
 * explicit deployment opt-in, requireLogin=true, valid signed session and
 * a configured password (or explicitly allowlisted SSO email).
 */
export async function GET(request, { params }) {
  try {
    if (process.env.ENABLE_TRACE_INSPECTION !== "true") {
      return NextResponse.json({ error: "Trace inspection disabled. Set ENABLE_TRACE_INSPECTION=true for approved deployments." }, { status: 403, headers: HEADERS });
    }
    const settings = await getSettings();
    if (settings.requireLogin === false) {
      return NextResponse.json({ error: "Enable dashboard login to inspect request payloads." }, { status: 403, headers: HEADERS });
    }
    const cookieStore = await cookies();
    const session = await getDashboardAuthSession(cookieStore.get("auth_token")?.value);
    if (!session?.authenticated) {
      return NextResponse.json({ error: "Login required" }, { status: 401, headers: HEADERS });
    }
    const ssoEmail = String(session.oidcEmail || session.samlEmail || "").trim().toLowerCase();
    const allowedSSO = (process.env.TRACE_VIEWER_EMAILS || "").split(",").map(s => s.trim().toLowerCase()).filter(Boolean);
    const approved = ssoEmail ? allowedSSO.includes(ssoEmail) : !!settings.password && !session.oidc && !session.saml;
    if (!approved) {
      return NextResponse.json({ error: "Your account is not approved to view conversation payloads." }, { status: 403, headers: HEADERS });
    }
    const { id } = await params;
    if (typeof id !== "string" || id.length > 250 || !id) {
      return NextResponse.json({ error: "Invalid trace identifier" }, { status: 400, headers: HEADERS });
    }
    const row = await getRequestDetailById(id);
    if (!row) return NextResponse.json({ error: "Trace not found" }, { status: 404, headers: HEADERS });
    // Defense in depth: legacy stored traces might predate the redaction fix.
    const detail = redactTracePayload(row);
    console.info("[TRACE_AUDIT] payload inspected", { id, actor: ssoEmail || "password-session", at: new Date().toISOString() });
    return NextResponse.json({ detail }, { headers: HEADERS });
  } catch (error) {
    console.error("[TRACE_AUDIT] fetch failed:", error?.message || error);
    return NextResponse.json({ error: "Unable to load trace" }, { status: 500, headers: HEADERS });
  }
}
