import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { getProviderConnections } from "@/lib/db/repos/connectionsRepo";
import { authorizeUrl, COOKIE, localAssistantStatus, usableToken, workbuddyConfig } from "@/lib/integrations/workbuddy";
import { shouldUseSecureCookie } from "@/lib/auth/dashboardSession";

export const dynamic = "force-dynamic";

export async function GET(request) {
  const config = workbuddyConfig(request);
  if (new URL(request.url).searchParams.get("action") === "authorize") {
    if (!config.configured) {
      return NextResponse.json({ error: "WorkBuddy developer app not configured or TopRouter encryption key missing" }, { status: 503 });
    }
    const state = crypto.randomBytes(32).toString("base64url");
    const response = NextResponse.redirect(authorizeUrl(config, state));
    response.cookies.set(COOKIE, state, {
      path: "/api/integrations/workbuddy/callback", httpOnly: true,
      secure: shouldUseSecureCookie(request), sameSite: "lax", maxAge: 600,
    });
    response.headers.set("Cache-Control", "no-store");
    return response;
  }

  const connections = await getProviderConnections({ provider: "workbuddy" });
  const accounts = [];
  for (const c of connections) {
    let online = null;
    let status = "connected";
    if (config.configured && c.isActive) {
      try {
        const token = await usableToken(config, c);
        const info = await localAssistantStatus(token);
        online = typeof info?.online === "boolean" ? info.online : null;
      } catch {
        status = "reauthorization_or_scope_required";
      }
    }
    accounts.push({ id: c.id, name: c.name, isActive: c.isActive,
      expiresAt: c.expiresAt, online, status });
  }
  return NextResponse.json({
    configured: config.configured, callbackUrl: config.redirectUri,
    accounts,
  }, { headers: { "Cache-Control": "no-store" } });
}
