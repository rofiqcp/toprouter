import { NextRequest, NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { proxy, isLocalRequest } from "@/dashboardGuard";

export async function POST(request) {
  const expected=process.env.TOPROUTER_INTERNAL_TOKEN||"";
  const actual=request.headers.get("x-toprouter-internal-token")||"";
  if(process.env.TOPROUTER_PROCESS_ROLE!=="admin" || !expected || Buffer.byteLength(actual)!==Buffer.byteLength(expected)
    || !timingSafeEqual(Buffer.from(expected),Buffer.from(actual)) || !isLocalRequest(request)) return new Response(null,{status:404});
  try {
    const {host,pathname}=await request.json();
    if(typeof host!=="string" || !/^[a-zA-Z0-9.\-:\[\]]{1,255}$/.test(host)
      || typeof pathname!=="string" || !pathname.startsWith("/dashboard") || pathname.includes("\\")) return new Response(null,{status:400});
    const check=new NextRequest("http://"+host+"/dashboard",{headers:{host,cookie:request.headers.get("cookie")||""}});
    const decision=await proxy(check);
    return NextResponse.json({allowed:decision.headers.get("x-middleware-next")==="1"},{headers:{"cache-control":"no-store"}});
  } catch {return new Response(null,{status:503});}
}
