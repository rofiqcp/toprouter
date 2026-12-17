import { NextResponse } from "next/server";


export default async function proxy(request) {
  if (process.env.TOPROUTER_PROCESS_ROLE === "frontend") {
    const pathname=request.nextUrl.pathname;
    if (pathname==="/") return NextResponse.redirect(new URL("/dashboard",request.url));
    if (pathname.startsWith("/dashboard")) {
      const token=process.env.TOPROUTER_INTERNAL_TOKEN;
      const port=Number(process.env.TOPROUTER_ADMIN_PORT||"3031");
      if (!token || !Number.isInteger(port) || port<1 || port>65535) return new Response("Authorization backend unavailable",{status:503});
      try {
        const response=await fetch("http://127.0.0.1:"+port+"/api/internal/frontend-guard",{
          method:"POST",redirect:"error",cache:"no-store",signal:AbortSignal.timeout(5000),
          headers:{"content-type":"application/json","x-toprouter-internal-token":token,"cookie":request.headers.get("cookie")||""},
          body:JSON.stringify({host:request.headers.get("host")||"",pathname}),
        });
        if (!response.ok) return new Response("Authorization backend unavailable",{status:503});
        const result=await response.json();
        return result.allowed===true ? NextResponse.next() : NextResponse.redirect(new URL("/login",request.url));
      } catch {return new Response("Authorization backend unavailable",{status:503});}
    }
    if (/^\/(?:api|v1|v1beta|codex|responses|__mimo_login)(?:\/|$)/.test(pathname)) return new Response("Not found",{status:404});
    return NextResponse.next();
  }
  const {proxy:dashboardProxy,isAuthenticated}=await import("./dashboardGuard");
  const {
  sessionFromRequest,
  isAccountProxyPath,
  isMimoTakeoverPath,
  takeoverUpstreamPath,
  proxyAccountRequest,
  runTakeover,
  attachSessionCookie,
  originOf,
} = await import("./lib/mimoLoginSession");
  // Xiaomi account session-login proxy (src/lib/mimoLoginSession.js).
  // Session state (region + accumulated cookie jar) travels in the httpOnly
  // 9r_mimo_login cookie — route handlers and this proxy run in separate
  // bundles, so module-level maps are NOT shared. The cookie is only set by
  // the auth-gated login/start route, and the branch below ALSO requires a
  // valid dashboard session: a forged 9r_mimo_login cookie (client-controlled
  // header, unsigned payload) must never turn the app into an unauthenticated
  // forwarder. No URL-carried session — it would leak the jar via history/logs/Referer.
  const cookies = request.headers.get("cookie") || "";
  const hasSessionCookie = cookies.includes("9r_mimo_login=");
  const { pathname } = request.nextUrl;
  if (hasSessionCookie && !(await isAuthenticated(request))) {
    // Forged or stale session cookie without dashboard auth — drop it early.
    const res = await dashboardProxy(request);
    const headers = new Headers(res.headers);
    headers.append("Set-Cookie", "9r_mimo_login=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0");
    return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
  }
  if (!hasSessionCookie && /^\/(fe\/|pass)/.test(pathname) && !pathname.startsWith("/_next")) {
    // Anomaly: a login-flow XHR arrived without the session — the classic
    // cause of silent SPA "Something went wrong" 404s. Narrow to login paths
    // so unrelated unknown routes don't spam this.
    console.log(`${new Date().toISOString().slice(11,23)} [mimo-login] no-session ${pathname}`);
  }
  if (hasSessionCookie) {
    const sess = sessionFromRequest(request);
    if (sess) {
      const origin = originOf(request);
      try {
        if (isMimoTakeoverPath(pathname)) {
          const upstreamUrl = `${sess.upstreamBase}${takeoverUpstreamPath(pathname)}${request.nextUrl.search || ""}`;
          return attachSessionCookie(await runTakeover(sess, upstreamUrl, origin), sess);
        }
        if (isAccountProxyPath(pathname)) {
          return attachSessionCookie(await proxyAccountRequest(sess, request, origin), sess);
        }
      } catch (e) {
        console.log(`${new Date().toISOString().slice(11,23)} [mimo-login] proxy error:`, e?.message || e);
        return new Response("mimo login proxy error", { status: 502 });
      }
    } else {
      // Anomaly (should not happen in a healthy flow): cookie present but unparseable.
      console.log(`${new Date().toISOString().slice(11,23)} [mimo-login] session cookie undecodable — falling through (${pathname})`);
    }
  }

  // Cookie present but expired/invalid — clear it on the way past.
  if (hasSessionCookie) {
    const res = await dashboardProxy(request);
    const headers = new Headers(res.headers);
    headers.append("Set-Cookie", "9r_mimo_login=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0");
    return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
  }

  return dashboardProxy(request);
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon\\.ico).*)"],
};
