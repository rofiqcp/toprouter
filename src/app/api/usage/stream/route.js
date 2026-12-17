// Stream live usage events from the process which actually handles AI traffic.
// The authenticated dashboard stays on Next.js; this private source is loopback-only.
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request) {
  const port = Number(process.env.BACKEND_PORT || 3030);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    return new Response("Invalid backend configuration", { status: 503 });
  }

  try {
    const upstream = await fetch(`http://127.0.0.1:${port}/internal/usage/stream`, {
      cache: "no-store",
      headers: { Accept: "text/event-stream" },
      signal: request.signal,
    });
    if (!upstream.ok || !upstream.body) {
      await upstream.body?.cancel();
      return new Response("Usage activity stream unavailable", { status: 503 });
    }

    return new Response(upstream.body, {
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        "X-Accel-Buffering": "no",
        Connection: "keep-alive",
      },
    });
  } catch (error) {
    // EventSource automatically reconnects when backend restarts.
    console.error("[usage-stream] Backend feed unavailable:", error.message);
    return new Response("Usage activity stream unavailable", { status: 503 });
  }
}
