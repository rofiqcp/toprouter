import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { COOKIE, exchangeCode, persistConnection, profile, workbuddyConfig } from "@/lib/integrations/workbuddy";

export const dynamic = "force-dynamic";

function go(request, result) {
  const config = workbuddyConfig(request);
  const url = new URL("/dashboard/providers/workbuddy", config.redirectUri);
  url.searchParams.set("result", result);
  const response = NextResponse.redirect(url);
  response.cookies.set(COOKIE, "", { path: "/api/integrations/workbuddy/callback", maxAge: 0 });
  response.headers.set("Cache-Control", "no-store");
  return response;
}

export async function GET(request) {
  const params = new URL(request.url).searchParams;
  const state = params.get("state") || "";
  const expected = request.cookies.get(COOKIE)?.value || "";
  if (!state || !expected || state.length !== expected.length ||
      !crypto.timingSafeEqual(Buffer.from(state), Buffer.from(expected))) {
    return go(request, "invalid_state");
  }
  if (params.has("error")) return go(request, "authorization_denied");
  const code = params.get("code");
  const config = workbuddyConfig(request);
  if (!code || !config.configured) return go(request, "not_configured");
  try {
    const tokens = await exchangeCode(config, code);
    let user = {};
    try { user = await profile(tokens.access_token); } catch { /* scope may not include profile */ }
    await persistConnection(tokens, user);
    return go(request, "connected");
  } catch {
    return go(request, "exchange_failed");
  }
}
