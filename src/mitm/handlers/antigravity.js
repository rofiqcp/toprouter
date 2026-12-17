const { err, createResponseDumper } = require("../logger");
const { IS_DEV } = require("../config");
const { fetchRouter, pipeSSE } = require("./base");

// Some providers force streaming even when the IDE called generateContent.
// Collapse their already-translated Cloud Code SSE frames into one native JSON
// response. Never return text/event-stream from the non-streaming endpoint.
function collapseAntigravitySse(sseText) {
  const output = { response: { candidates: [{ content: { role: "model", parts: [] }, finishReason: "STOP" }] } };
  const candidate = output.response.candidates[0];
  let received = false;
  for (const line of String(sseText || "").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("data:")) continue;
    const raw = trimmed.slice(5).trim();
    if (!raw || raw === "[DONE]") continue;
    let frame;
    try { frame = JSON.parse(raw); } catch { continue; }
    if (frame.error) throw new Error(frame.error.message || "Model stream failed");
    const response = frame.response;
    if (!response) continue;
    const current = response.candidates?.[0];
    if (current) {
      received = true;
      for (const part of current.content?.parts || []) {
        if (!part || (part.text === "" && !part.thought && !part.thoughtSignature && !part.functionCall && !part.inlineData)) continue;
        const previous = candidate.content.parts.at(-1);
        if (typeof part.text === "string" && part.text && previous &&
          typeof previous.text === "string" && !previous.thoughtSignature && !part.thoughtSignature &&
          !previous.functionCall && !part.functionCall && previous.thought === part.thought) {
          previous.text += part.text;
        } else {
          candidate.content.parts.push(part);
        }
      }
      if (current.finishReason) candidate.finishReason = current.finishReason;
    }
    if (response.usageMetadata) output.response.usageMetadata = response.usageMetadata;
    if (response.modelVersion) output.response.modelVersion = response.modelVersion;
    if (response.responseId) output.response.responseId = response.responseId;
    if (frame.traceId) output.traceId = frame.traceId;
  }
  if (!received) throw new Error("No valid Antigravity response frames received");
  if (!candidate.content.parts.length) candidate.content.parts.push({ text: "" });
  return output;
}

/**
 * Intercept Antigravity request — forward Gemini body as-is to /v1/chat/completions.
 * Router auto-detects format via body.userAgent==="antigravity" + body.request.contents,
 * runs antigravity→openai→provider→openai→antigravity translators internally.
 */
async function intercept(req, res, bodyBuffer, mappedModel) {
  const dumper = IS_DEV ? createResponseDumper(req, "intercept-antigravity") : null;
  const isStream = req.url.includes(":streamGenerateContent");
  try {
    const body = JSON.parse(bodyBuffer.toString());
    const rawModel = String(body.model || req.url.match(/\/models\/([^/:?]+)/)?.[1] || "").replace(/^models\//, "");
    // The saved Antigravity mapping may select a provider instead of a full
    // provider/model pair. Preserve the IDE-selected model in that case.
    const providerOnly = /^(?:ag|antigravity)$/i.test(mappedModel);
    if (providerOnly && !rawModel) throw new Error("Antigravity request has no model to route");
    body.model = providerOnly ? `antigravity/${rawModel}` : mappedModel;
    // This path receives the IDE-native Cloud Code envelope, not OpenAI JSON.
    // Preserve its multiple systemInstruction.parts, tools, requestId and contents.
    body.userAgent = "antigravity";
    body._mitmNative = providerOnly || /^(?:ag|antigravity)\//i.test(mappedModel);
    body.stream = isStream;

    const routerRes = await fetchRouter(body, "/v1/chat/completions", req.headers);
    const contentType = routerRes.headers.get("content-type") || "";
    if (!isStream && routerRes.ok && contentType.includes("text/event-stream")) {
      const nativeResponse = collapseAntigravitySse(await routerRes.text());
      const json = JSON.stringify(nativeResponse);
      if (dumper) { dumper.writeChunk(json); dumper.end(); }
      res.writeHead(routerRes.status, { "Content-Type": "application/json" });
      res.end(json);
    } else {
      await pipeSSE(routerRes, res, dumper);
    }
  } catch (error) {
    err(`[antigravity] ${error.message}`);
    if (dumper) { dumper.writeChunk(`\n[ERROR] ${error.message}\n`); dumper.end(); }
    // For stream endpoint, send SSE error chunk so SDK doesn't hang waiting
    if (isStream) {
      if (!res.headersSent) res.writeHead(200, { "Content-Type": "text/event-stream" });
      res.end(`data: ${JSON.stringify({ error: { message: error.message } })}\r\n\r\n`);
    } else {
      if (!res.headersSent) res.writeHead(500, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: { message: error.message, type: "mitm_error" } }));
    }
  }
}

module.exports = { intercept, collapseAntigravitySse };
