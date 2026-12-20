/**
 * TopRouter Express Backend — standalone SSE proxy server.
 *
 * Runs on a separate port (default 3030) from Next.js frontend.
 * Handles all /v1/* and /v1beta/* LLM proxy routes.
 * This decouples the SSE streaming event loop from React SSR,
 * preventing UI lag during long chat completions.
 */

import express from "express";
import { expressToWebRequest, webResponseToExpress } from "./adapter.js";
import { createRateLimitMiddleware } from "./middleware/rateLimit.js";

// ─── Handlers (same modules used by Next.js routes) ───
import { handleChat } from "../sse/handlers/chat.js";
import { handleStt } from "../sse/handlers/stt.js";
import { handleTts } from "../sse/handlers/tts.js";
import { handleEmbeddings } from "../sse/handlers/embeddings.js";
import { handleSystemone } from "../sse/handlers/systemone.js";
import { handleImageGeneration } from "../sse/handlers/imageGeneration.js";
import { handleImageEdit } from "../sse/handlers/imageEdit.js";
import { handleSearch } from "../sse/handlers/search.js";
import { handleFetch } from "../sse/handlers/fetch.js";
import {
  handleVideoGeneration,
  handleVideoCreate,
  handleVideoGet,
} from "../sse/handlers/videoGeneration.js";
import { GET as handleModels } from "../app/api/v1/models/route.js";
import { GET as handleModelsInfo } from "../app/api/v1/models/info/route.js";
import { GET as handleModelDetail } from "../app/api/v1/models/[...model]/route.js";
import { POST as handleCountTokens } from "../app/api/v1/messages/count_tokens/route.js";
import { POST as handleResponsesCompact } from "../app/api/v1/responses/compact/route.js";
import { GET as handleAudioVoices } from "../app/api/v1/audio/voices/route.js";
import { GET as handleV1BetaModels } from "../app/api/v1beta/models/route.js";
import { POST as handleV1BetaPathPost } from "../app/api/v1beta/models/[...path]/route.js";
import { initTranslators } from "open-sse/translator/index.js";
import { getActiveRequests, statsEmitter, handleForeignUsageUpdate, listenForUsageUpdates } from "../lib/usageDb.js";

// ─── Config ───
const BACKEND_PORT = parseInt(process.env.BACKEND_PORT || "3030", 10);
const BACKEND_HOST = process.env.BACKEND_HOST || "127.0.0.1";
const BASE_URL = `http://${BACKEND_HOST}:${BACKEND_PORT}`;
const NEXT_BASE_URL = `http://127.0.0.1:${process.env.PORT || "20128"}`;

// ─── Translator init (once) ───
let translatorsInitialized = false;
async function ensureTranslators() {
  if (!translatorsInitialized) {
    await initTranslators();
    translatorsInitialized = true;
  }
}

// ─── Express app ───
const app = express();

// Normalize duplicate /v1/v1 prefix (some OpenAI SDKs append /v1 to a baseURL ending in /v1)
app.use((req, _res, next) => {
  if (req.url === "/v1/v1" || req.url.startsWith("/v1/v1/") || req.url.startsWith("/v1/v1?")) {
    req.url = req.url.slice(3);
  }
  next();
});

// CORS — same as Next.js route handlers
app.use((req, res, next) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "*");
  res.setHeader("Access-Control-Max-Age", "86400");
  if (req.method === "OPTIONS") {
    return res.status(204).end();
  }
  next();
});

// Rate limiting — protect against DoS attacks
// 1000 requests per minute per IP (adjustable via env)
const rateLimitMax = parseInt(process.env.RATE_LIMIT_MAX || "1000", 10);
const rateLimitWindowMs = parseInt(process.env.RATE_LIMIT_WINDOW_MS || "60000", 10);
app.use(createRateLimitMiddleware(rateLimitMax, rateLimitWindowMs));

// ─── Helper: wrap a Web-API handler into Express middleware ───
function wrapHandler(handler, needsInit = false, baseUrl = BASE_URL) {
  return async (req, res) => {
    const controller = new AbortController();
    const onAbort = () => controller.abort();
    const onClose = () => { if (!res.writableFinished) onAbort(); };
    req.once("aborted", onAbort);
    res.once("close", onClose);
    if (req.aborted || res.destroyed) onAbort();
    try {
      if (needsInit) await ensureTranslators();
      const webReq = expressToWebRequest(req, baseUrl, controller.signal);
      const webRes = await handler(webReq, req);
      await webResponseToExpress(webRes, res);
    } catch (err) {
      if (!controller.signal.aborted && err?.code !== "ERR_STREAM_PREMATURE_CLOSE") {
        console.error(`[backend] ${req.method} ${req.path} error:`, err);
        if (!res.headersSent && !res.destroyed) {
          res.status(500).json({ error: "Internal server error" });
        }
      }
    } finally {
      req.off("aborted", onAbort);
      res.off("close", onClose);
    }
  };
}

// ═══════════════════════════════════════
//  V1 ROUTES — LLM Proxy
// ═══════════════════════════════════════

// Chat completions (OpenAI format)
app.post("/v1/chat/completions", wrapHandler(handleChat, true));

// Audio — STT
app.post("/v1/audio/transcriptions", wrapHandler(handleStt));

// Audio — TTS
app.post("/v1/audio/speech", wrapHandler(handleTts));

// Audio — Voices list (uses Next.js origin for internal media-provider voice APIs)
app.get("/v1/audio/voices", wrapHandler((webReq) => handleAudioVoices(webReq), false, NEXT_BASE_URL));

// Embeddings & SystemOne
app.post("/v1/embeddings", wrapHandler(handleEmbeddings));
app.post("/v1/systemone", wrapHandler(handleSystemone));

// Search & Web fetch
app.post("/v1/search", wrapHandler(handleSearch));
app.post("/v1/web/fetch", wrapHandler(handleFetch));

// Images — generation & edit
app.post("/v1/images/generations", wrapHandler(handleImageGeneration));
app.post("/v1/images/edits", wrapHandler(handleImageEdit));

// Video — synchronous generation (legacy / Vertex / OpenRouter)
app.post("/v1/video/generations", wrapHandler(handleVideoGeneration));

// Videos — async generation / edit / extension / poll (xAI Grok Imagine & compatible)
app.post("/v1/videos/generations", wrapHandler((webReq) => handleVideoCreate(webReq, "generations")));
app.post("/v1/videos/edits", wrapHandler((webReq) => handleVideoCreate(webReq, "edits")));
app.post("/v1/videos/extensions", wrapHandler((webReq) => handleVideoCreate(webReq, "extensions")));
app.get("/v1/videos/:id", wrapHandler((webReq, req) => handleVideoGet(webReq, req.params.id)));

// Tasks — async polling (alibaba-media video generation)
app.get("/v1/tasks/:taskId", wrapHandler(async (request) => {
  try {
    const url = new URL(request.url);
    const taskId = url.pathname.split("/").pop();
    if (!taskId) return new Response(JSON.stringify({ error: "Missing taskId" }), { status: 400 });

    const { pollAsyncTask } = await import("open-sse/handlers/imageProviders/alibabaMedia.js");
    const result = await pollAsyncTask(taskId);

    if (result.error) {
      return new Response(JSON.stringify({ error: result.error }), { status: 400 });
    }

    return new Response(JSON.stringify(result), { status: 200 });
  } catch (err) {
    console.error("[tasks] polling error:", err);
    return new Response(JSON.stringify({ error: err.message }), { status: 500 });
  }
}));

// Models — list, info, and single-model detail (delegates to canonical Next.js handlers)
app.get("/v1/models", wrapHandler((webReq) => handleModels(webReq)));
app.get("/v1/models/info", wrapHandler((webReq) => handleModelsInfo(webReq)));
app.get(/^\/v1\/models\/(.+)$/, wrapHandler((webReq, req) => {
  const raw = req.params?.[0] || req.path.replace(/^\/v1\/models\//, "");
  const segments = raw.split("/").filter(Boolean).map(decodeURIComponent);
  return handleModelDetail(webReq, { params: Promise.resolve({ model: segments }) });
}));

// Messages (Claude format) — uses handleChat with auto-convert
app.post("/v1/messages", wrapHandler(handleChat, true));

// Messages — count tokens
app.post("/v1/messages/count_tokens", wrapHandler((webReq) => handleCountTokens(webReq)));

// Responses API (OpenAI Responses format)
app.all("/v1/responses", wrapHandler(handleChat, true));

// Responses — compact
app.post("/v1/responses/compact", wrapHandler((webReq) => handleResponsesCompact(webReq), true));

// Ollama-compatible /api/chat
app.post("/v1/api/chat", wrapHandler(handleChat, true));

// v1 root — health check
app.all("/v1", (req, res) => {
  res.json({ status: "ok", service: "toprouter-backend", version: process.env.APP_VERSION || "0.6.3" });
});

// ═══════════════════════════════════════
//  V1BETA ROUTES — Gemini compatibility
// ═══════════════════════════════════════

app.get("/v1beta/models", wrapHandler((webReq) => handleV1BetaModels(webReq)));

app.post(/^\/v1beta\/models\/(.+)$/, wrapHandler((webReq, req) => {
  const raw = req.params?.[0] || req.path.replace(/^\/v1beta\/models\//, "");
  const segments = raw.split("/").filter(Boolean).map(decodeURIComponent);
  return handleV1BetaPathPost(webReq, { params: Promise.resolve({ path: segments }) });
}, true));

// ─── Local-only live usage feed ───
// Proxy requests are handled by this Express process, not the Next.js UI process.
// The in-memory activity emitter must therefore be consumed here and forwarded
// through the authenticated Next.js /api/usage/stream route.
const activityClients = new Set();
let activityBroadcast = null;
let queuedActivityKind = null;

function broadcastActivity(kind = "activity") {
  if (activityClients.size === 0) return;
  if (kind === "update" || queuedActivityKind !== "update") queuedActivityKind = kind;
  if (activityBroadcast) return;

  activityBroadcast = (async () => {
    while (queuedActivityKind) {
      const currentKind = queuedActivityKind;
      queuedActivityKind = null;
      try {
        const state = await getActiveRequests();
        const frame = `event: activity\ndata: ${JSON.stringify(state)}\n\n`;
        for (const res of activityClients) {
          if (res.destroyed || res.writableEnded) {
            activityClients.delete(res);
            continue;
          }
          res.write(frame);
          if (currentKind === "update") res.write("event: usage-updated\ndata: {}\n\n");
        }
      } catch (error) {
        console.error("[backend] Usage activity feed error:", error.message);
      }
    }
  })().finally(() => { activityBroadcast = null; });
}
statsEmitter.on("pending", () => broadcastActivity("activity"));
statsEmitter.on("update", () => broadcastActivity("update"));
// Usage written by other processes (admin backend, worker, MITM) arrives through PostgreSQL NOTIFY.
const stopUsageListener = listenForUsageUpdates(handleForeignUsageUpdate);

app.get("/internal/usage/stream", (req, res) => {
  // Never expose internal live state to remote clients, even if backend is
  // accidentally bound to 0.0.0.0. The public feed is guarded by Next auth.
  const peer = req.socket.remoteAddress;
  if (!["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(peer)) {
    return res.sendStatus(403);
  }
  res.status(200);
  res.set({
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache, no-transform",
    "X-Accel-Buffering": "no",
    Connection: "keep-alive",
  });
  res.flushHeaders();
  res.write("retry: 1000\n\n");
  activityClients.add(res);
  broadcastActivity("activity"); // immediate snapshot, including in-flight calls
  const keepalive = setInterval(() => {
    if (!res.destroyed && !res.writableEnded) res.write(": ping\n\n");
  }, 15000);
  keepalive.unref?.();
  res.once("close", () => {
    clearInterval(keepalive);
    activityClients.delete(res);
  });
});

// ═══════════════════════════════════════
//  HEALTH + STARTUP
// ═══════════════════════════════════════

app.get("/health", (req, res) => {
  res.json({ status: "ok", uptime: process.uptime(), pid: process.pid });
});

// Install database-backed model metadata in the separate inference process.
const { installCatalogSource } = await import("open-sse/providers/catalogOverride.js");
const { installCustomCapsSource } = await import("open-sse/providers/customCapsOverride.js");
await installCatalogSource();
await installCustomCapsSource();

// Start server
const server = app.listen(BACKEND_PORT, BACKEND_HOST, () => {
  console.log(`[backend] SSE proxy server listening on ${BACKEND_HOST}:${BACKEND_PORT}`);
  console.log(`[backend] Handling /v1/* and /v1beta/* routes`);
});
// Allow long-running streaming/reasoning/media requests without premature Node HTTP timeouts.
server.requestTimeout = 0;
server.headersTimeout = 0;
server.keepAliveTimeout = 65_000;

// Graceful shutdown
process.on("SIGTERM", () => {
  console.log("[backend] SIGTERM received, shutting down...");
  stopUsageListener();
  server.close(() => process.exit(0));
});

process.on("SIGINT", () => {
  console.log("[backend] SIGINT received, shutting down...");
  stopUsageListener();
  server.close(() => process.exit(0));
});

export { app, server };
