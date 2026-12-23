// Live usage events for the dashboard. In-flight requests live in the memory of
// whichever process serves them: this one (the admin backend handles /v1 behind
// the public listener) and the loopback inference backend. Merge both feeds.
import { statsEmitter, getActiveRequests } from "@/lib/usageDb";
import { mergeState } from "@/lib/usage/mergeLiveState";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const RETRY_MS = 2000;
const KEEPALIVE_MS = 15000;

export async function GET(request) {
  const port = Number(process.env.BACKEND_PORT || 3030);
  const encoder = new TextEncoder();
  const upstreamAbort = new AbortController();
  let cleanup = () => {};

  const stream = new ReadableStream({
    start(controller) {
      let closed = false;
      let remote = null;
      let sending = false;
      let dirty = false;

      const write = (text) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(text));
        } catch {
          cleanup();
        }
      };
      // One frame at a time, so an older snapshot can never overtake a newer one.
      const sendActivity = async () => {
        dirty = true;
        if (sending) return;
        sending = true;
        try {
          while (dirty && !closed) {
            dirty = false;
            const state = mergeState(await getActiveRequests(), remote);
            write(`event: activity\ndata: ${JSON.stringify(state)}\n\n`);
          }
        } catch (error) {
          console.error("[usage-stream] Activity snapshot failed:", error.message);
        } finally {
          sending = false;
        }
      };
      const sendUpdate = async () => {
        await sendActivity();
        write("event: usage-updated\ndata: {}\n\n");
      };

      statsEmitter.on("activity", sendActivity);
      statsEmitter.on("pending", sendActivity);
      statsEmitter.on("update", sendUpdate);
      const keepalive = setInterval(() => write(": ping\n\n"), KEEPALIVE_MS);

      cleanup = () => {
        if (closed) return;
        closed = true;
        clearInterval(keepalive);
        upstreamAbort.abort();
        statsEmitter.off("activity", sendActivity);
        statsEmitter.off("pending", sendActivity);
        statsEmitter.off("update", sendUpdate);
        try { controller.close(); } catch { /* already closed */ }
      };
      request.signal.addEventListener("abort", cleanup, { once: true });

      // Relay the inference backend; reconnect while this client stays connected.
      const relay = async () => {
        while (!closed) {
          try {
            const upstream = await fetch(`http://127.0.0.1:${port}/internal/usage/stream`, {
              cache: "no-store",
              headers: { Accept: "text/event-stream" },
              signal: upstreamAbort.signal,
            });
            if (!upstream.ok || !upstream.body) throw new Error("HTTP " + upstream.status);
            const decoder = new TextDecoder();
            let buffer = "";
            for await (const chunk of upstream.body) {
              buffer += decoder.decode(chunk, { stream: true });
              const frames = buffer.split("\n\n");
              buffer = frames.pop();
              for (const frame of frames) {
                if (frame.startsWith("event: usage-updated")) write("event: usage-updated\ndata: {}\n\n");
                if (!frame.startsWith("event: activity")) continue;
                remote = JSON.parse(frame.slice(frame.indexOf("data: ") + 6));
                await sendActivity();
              }
            }
          } catch (error) {
            if (!closed) console.error("[usage-stream] Backend feed unavailable:", error.message);
          }
          if (closed) return;
          remote = null;
          await sendActivity();
          await new Promise((resolve) => setTimeout(resolve, RETRY_MS));
        }
      };

      write("retry: 1000\n\n");
      void sendActivity();
      if (Number.isInteger(port) && port > 0 && port <= 65535) void relay();
    },
    cancel() {
      cleanup();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      "X-Accel-Buffering": "no",
      Connection: "keep-alive",
    },
  });
}
