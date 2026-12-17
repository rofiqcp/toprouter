/**
 * Express → Web API adapter.
 *
 * Converts Express (req, res) into Web API (Request, Response) objects
 * so the existing SSE handlers (which all take `Request` → return `Response`)
 * can be reused without any changes.
 */

import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

/**
 * Build a Web API Request from an Express req.
 * Handles JSON bodies, FormData (multipart), and raw streams.
 */
export function expressToWebRequest(req, baseUrl, signal) {
  const url = `${baseUrl}${req.originalUrl || req.url}`;
  const headers = new Headers();
  for (const [key, value] of Object.entries(req.headers)) {
    if (value) headers.set(key, Array.isArray(value) ? value.join(", ") : value);
  }

  // Body handling
  let body;
  if (req.is("multipart/form-data") || req.is("application/octet-stream")) {
    // Pass raw Node readable stream — Web API Request accepts Uint8Array | string | ReadableStream | null
    body = Readable.toWeb(req);
  } else if (req.body && typeof req.body === "object") {
    // Express already parsed JSON — repack as string so handler can call request.json()
    body = JSON.stringify(req.body);
    headers.set("Content-Type", "application/json");
  } else if (typeof req.body === "string") {
    body = req.body;
  } else {
    // No body parsed yet — pass the raw stream
    if (req.readable) {
      body = Readable.toWeb(req);
    } else {
      body = null;
    }
  }

  return new Request(url, { duplex: "half",
    method: req.method,
    headers,
    signal,
    body: ["GET", "HEAD"].includes(req.method) ? null : body,
  });
}

/**
 * Pipe a Web API Response back into an Express res.
 * Handles SSE streams (text/event-stream), JSON, and binary.
 */
export async function webResponseToExpress(webResponse, res) {
  // Status
  res.status(webResponse.status);

  // Headers
  for (const [key, value] of webResponse.headers.entries()) {
    const lower = key.toLowerCase();
    // Skip transfer-encoding — Express handles chunking; set-cookie handled below
    if (lower === "transfer-encoding" || lower === "set-cookie") continue;
    res.setHeader(key, value);
  }
  const setCookies = webResponse.headers.getSetCookie?.() || [];
  if (setCookies.length > 0) {
    res.setHeader("Set-Cookie", setCookies);
  }

  if (res.destroyed) {
    await webResponse.body?.cancel().catch(() => {});
    return;
  }
  if (webResponse.body) {
    // Await completion; pipeline destroys the source on client disconnect.
    try {
      await pipeline(Readable.fromWeb(webResponse.body), res);
    } catch (err) {
      if (err?.code !== "ERR_STREAM_PREMATURE_CLOSE" && !res.destroyed) throw err;
    }
  } else {
    res.end();
  }
}
