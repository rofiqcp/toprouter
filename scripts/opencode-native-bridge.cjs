// Authenticated localhost bridge to the OFFICIAL OpenCode v2 HTTP API.
// This is not an HTTP header impersonation or a bypass of the upstream free quota.
// It uses the user's actual OpenCode Console login stored in the official CLI.
// No remote network listening, no paid models, no tools or filesystem access requested.
"use strict";
const http = require("node:http");
const fs = require("node:fs");
const crypto = require("node:crypto");
const { spawn } = require("node:child_process");

const HOST = "127.0.0.1";
const PORT = 24191;
const SECRET_FILE = "/home/sirobo/.config/opencode/toprouter-native-bridge-secret.json";
const EXECUTABLE = "/home/sirobo/.local/bin/opencode";
const WORKSPACE = "/home/sirobo/.config/opencode/toprouter-bridge-workspace";
const secrets = JSON.parse(fs.readFileSync(SECRET_FILE, "utf8"));
const catalogModule = import("../open-sse/services/opencodeFreeCatalog.js");
let busy = 0;
// Bounded concurrency with a short wait queue instead of failing fast: bursts
// (combo fan-out, dashboard "Test All") are served in order rather than 429'd.
const MAX_CONCURRENCY = Math.max(1, Number(process.env.OPENCODE_BRIDGE_CONCURRENCY) || 2);
const MAX_QUEUE = Math.max(0, Number(process.env.OPENCODE_BRIDGE_QUEUE) || 16);
const QUEUE_WAIT_MS = Math.max(1000, Number(process.env.OPENCODE_BRIDGE_QUEUE_WAIT_MS) || 45000);
const waiters = [];
function acquire(signal) {
  if (busy < MAX_CONCURRENCY) { busy++; return Promise.resolve(); }
  if (waiters.length >= MAX_QUEUE) {
    return Promise.reject(Object.assign(new Error("Local OpenCode native queue is full; retry later"), { status: 429, retryAfterMs: 5000 }));
  }
  return new Promise((resolve, reject) => {
    const waiter = { resolve: () => { cleanup(); busy++; resolve(); } };
    const timer = setTimeout(() => {
      const i = waiters.indexOf(waiter);
      if (i >= 0) waiters.splice(i, 1);
      cleanup();
      reject(Object.assign(new Error("Timed out waiting for a local OpenCode slot"), { status: 429, retryAfterMs: 5000 }));
    }, QUEUE_WAIT_MS);
    const onAbort = () => {
      const i = waiters.indexOf(waiter);
      if (i >= 0) waiters.splice(i, 1);
      cleanup();
      reject(Object.assign(new Error("Client disconnected"), { status: 499 }));
    };
    function cleanup() { clearTimeout(timer); signal?.removeEventListener("abort", onAbort); }
    signal?.addEventListener("abort", onAbort, { once: true });
    waiters.push(waiter);
  });
}
function release() {
  busy--;
  const next = waiters.shift();
  if (next) next.resolve();
}
// A provider "free usage limit" answer is honoured, never retried or bypassed:
// the model is parked until the provider's own retry window (or 60s) has passed.
const modelCooldown = new Map();
const send = (res, status, data) => {
  if (res.writableEnded) return;
  res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
  res.end(JSON.stringify(data));
};
function authorized(req) {
  const actual = Buffer.from(String(req.headers.authorization || "").replace(/^Bearer\s+/i, ""));
  const wanted = Buffer.from(secrets.bridgeToken);
  return actual.length === wanted.length && crypto.timingSafeEqual(actual, wanted);
}
// The real inference path is the official CLI. Health must not depend on
// an unused legacy HTTP session service or a model-wide quota placeholder.
let authStatus = { checkedAt: 0, ready: false };
let authPending = null;
async function officialCliReady() {
  if (Date.now() - authStatus.checkedAt < 60000) return authStatus.ready;
  if (authPending) return authPending;
  authPending = new Promise((resolve) => {
    if (!fs.existsSync(EXECUTABLE) || !fs.existsSync(WORKSPACE + "/opencode.json")) {
      resolve(false);
      return;
    }
    const child = spawn(EXECUTABLE, ["auth", "list"], {
      cwd: WORKSPACE, stdio: ["ignore", "pipe", "ignore"],
    });
    let output = "";
    const timer = setTimeout(() => child.kill("SIGKILL"), 4000);
    child.stdout.on("data", (part) => { if (output.length < 3000) output += String(part).slice(0, 3000); });
    child.once("error", () => { clearTimeout(timer); resolve(false); });
    child.once("close", (code) => {
      clearTimeout(timer);
      // OpenCode CLI v2.6+ lists the login as "OpenCode  Personal  stored";
      // older builds printed "OpenCode Console". Accept either credential label.
      resolve(code === 0 && /OpenCode\s+(Console|Personal)\b/i.test(output));
    });
  }).then((ready) => {
    authStatus = { checkedAt: Date.now(), ready };
    return ready;
  }).finally(() => { authPending = null; });
  return authPending;
}
function textFrom(messages) {
  if (!Array.isArray(messages) || messages.length === 0) throw Object.assign(new Error("messages array is required"), { status: 400 });
  const result = messages.map((m) => {
    if (!m || !["system","developer","user","assistant"].includes(m.role)) {
      throw Object.assign(new Error("Only text chat roles are currently supported"), { status: 422 });
    }
    let content;
    if (typeof m.content === "string") content = m.content;
    else if (Array.isArray(m.content) && m.content.every(x => x?.type === "text")) content = m.content.map(x=>x.text || "").join("\n");
    else throw Object.assign(new Error("OpenCode native bridge supports text-only chat"), { status: 422 });
    return "[" + m.role + "]\n" + content;
  }).join("\n\n");
  if (result.length > 100000) throw Object.assign(new Error("Conversation context exceeds bridge limit"), { status: 413 });
  return "Continue this conversation. Respect the system and developer instructions shown in the conversation. Return only the assistant's response.\n\n" + result + "\n\n[assistant]\n";
}
async function safeModel(value) {
  const id = String(value || "").replace(/^((?:oc|opencode)\/)/, "").replace(/\([^)]+\)$/, "");
  const { isOpenCodeFreeModelId, getOpenCodeFreeCatalog } = await catalogModule;
  if (!isOpenCodeFreeModelId(id)) throw Object.assign(new Error("This model is not an approved free chat model"), { status: 400 });
  let catalog;
  try { catalog = await getOpenCodeFreeCatalog(); }
  catch { throw Object.assign(new Error("Official OpenCode model catalog unavailable"), { status: 503 }); }
  if (catalog.stale) throw Object.assign(new Error("OpenCode model catalog is stale"), { status: 503 });
  if (!catalog.models.some(entry => entry.id === id)) throw Object.assign(new Error("Model is absent from the current official OpenCode Free catalog"), { status: 410 });
  return id;
}
// Drive the official OpenCode CLI, not a manually constructed V2 session.
// A project-local permissions policy is set to "ask" for every tool; non-interactive
// OpenCode runs reject tool permission requests without executing host actions.
async function runOfficialCli(model, message, signal) {
  const child = spawn(EXECUTABLE, [
    "run", "--standalone", "--archived", "--format", "json",
    "--model", "opencode/" + model, message,
  ], {
    cwd: WORKSPACE,
    env: { ...process.env, NO_COLOR: "1" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  let stderr = "";
  let assistantText = "";
  let upstreamError = null;
  let jsonBuffer = "";
  let bytes = 0;
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    child.kill("SIGKILL");
  }, 103000);
  const onAbort = () => { try { child.kill("SIGKILL"); } catch { /* already gone */ } };
  if (signal?.aborted) onAbort();
  else signal?.addEventListener("abort", onAbort, { once: true });
  function processLine(line) {
    let event;
    try { event = JSON.parse(line); } catch { return; }
    if (event?.type === "text" && typeof event?.part?.text === "string") {
      assistantText += event.part.text;
    }
    if (event?.type === "error") {
      upstreamError = event.error || { message: "Official OpenCode inference failed" };
    }
  }
  child.stdout.on("data", (data) => {
    bytes += data.length;
    if (bytes > 2 * 1024 * 1024) {
      upstreamError = { status: 413, message: "OpenCode response too large" };
      child.kill("SIGKILL");
      return;
    }
    jsonBuffer += String(data);
    let index;
    while ((index = jsonBuffer.indexOf("\n")) !== -1) {
      processLine(jsonBuffer.slice(0, index).trim());
      jsonBuffer = jsonBuffer.slice(index + 1);
    }
  });
  child.stderr.on("data", (chunk) => {
    if (stderr.length < 8192) stderr += String(chunk).slice(0, 8192 - stderr.length);
  });
  let code;
  try {
    code = await new Promise((resolve, reject) => {
      child.once("error", reject);
      child.once("close", resolve);
    });
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onAbort);
  }
  if (signal?.aborted) throw Object.assign(new Error("Client disconnected"), { status: 499 });
  if (jsonBuffer.trim()) processLine(jsonBuffer.trim());
  if (timedOut) throw Object.assign(new Error("Official OpenCode CLI timed out"), { status: 504 });
  if (upstreamError || code !== 0 || !assistantText.trim()) {
    const detail = upstreamError || {};
    const raw = String(detail.message || stderr || "OpenCode CLI returned no assistant text").slice(0, 260);
    const status = Number(detail.status);
    const isLimit = status === 429 || /FreeUsageLimitError|Free usage limit reached|rate.?limit/i.test(raw);
    const err = new Error(raw);
    err.status = isLimit ? 429 : (Number.isInteger(status) && status >= 400 && status < 600 ? status : 502);
    err.retryAfterMs = Number(detail.retryAfterMs);
    throw err;
  }
  return assistantText;
}

async function generate(body, signal) {
  const model = await safeModel(body.model);
  const parkedUntil = modelCooldown.get(model) || 0;
  if (parkedUntil > Date.now()) {
    throw Object.assign(new Error("OpenCode free usage limit reached for this model; retry later"),
      { status: 429, retryAfterMs: parkedUntil - Date.now() });
  }
  if (body.tool_choice === "required" || (typeof body.tool_choice === "object" && body.tool_choice)) {
    throw Object.assign(new Error("Text-only OpenCode bridge does not support required tool calls"), { status: 422 });
  }
  const message = textFrom(body.messages);
  // Tool permission prompts are automatically rejected by the official
  // non-interactive CLI. Never enable --auto for untrusted HTTP requests.
  let text;
  for (let attempt = 1; ; attempt++) {
    try {
      text = await runOfficialCli(model, message, signal);
      break;
    } catch (err) {
      if (err.status === 429) {
        const wait = Number.isFinite(err.retryAfterMs) && err.retryAfterMs > 0 ? err.retryAfterMs : 60000;
        modelCooldown.set(model, Date.now() + Math.min(wait, 15 * 60000));
        err.retryAfterMs = Math.min(wait, 15 * 60000);
        throw err;
      }
      // Retry once for transient CLI/upstream failures only (never for 4xx, limits, timeouts or aborts).
      if (attempt >= 2 || ![502, 503].includes(err.status) || signal?.aborted) throw err;
      await new Promise((resolve) => setTimeout(resolve, 600));
    }
  }
  return { model, text, cost: 0 };
}
function completion(model, text, stream) {
  const created = Math.floor(Date.now() / 1000);
  const id = "chatcmpl-oc-" + crypto.randomBytes(12).toString("hex");
  if (!stream) return { id, object: "chat.completion", created, model, choices: [{ index: 0, message: { role: "assistant", content: text }, finish_reason: "stop" }] };
  const item = (delta, finish_reason) => JSON.stringify({ id, object:"chat.completion.chunk", created, model, choices: [{index:0,delta,finish_reason}]});
  return [
    "data: " + item({ role:"assistant" }, null) + "\n\n",
    "data: " + item({ content: text }, null) + "\n\n",
    "data: " + item({}, "stop") + "\n\n",
    "data: [DONE]\n\n",
  ].join("");
}
const server = http.createServer(async (req,res) => {
  if (req.url === "/healthz") {
    // This endpoint reports only local bridge readiness, never bearer tokens.
    const ready = await officialCliReady();
    send(res, ready ? 200 : 503, { bridge:true, officialOpenCodeReady:ready, version:"v2",
      activeRequests:busy, queued:waiters.length, maxConcurrency:MAX_CONCURRENCY });
    return;
  }
  if (req.url !== "/zen/v1/chat/completions" || req.method !== "POST") { send(res,404,{ error: {message:"Not found"} }); return; }
  if (!authorized(req)) { send(res,401,{ error:{ message:"Internal bridge authentication required" } }); return; }
  const controller = new AbortController();
  res.on("close", () => { if (!res.writableEnded) controller.abort(); });
  let chunks=[], size=0;
  try {
    for await (const chunk of req) {
      size += chunk.length;
      if (size > 1024*1024) throw Object.assign(new Error("Request too large"), {status:413});
      chunks.push(chunk);
    }
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    await acquire(controller.signal);
    try {
      const out = await generate(body, controller.signal);
      if (body.stream) {
        res.writeHead(200, {"Content-Type":"text/event-stream; charset=utf-8","Cache-Control":"no-store","Connection":"keep-alive"});
        res.end(completion(out.model,out.text,true));
      } else send(res,200,completion(out.model,out.text,false));
    } finally { release(); }
  } catch (e) {
    if (controller.signal.aborted) return;
    const status = Number.isInteger(e.status) && e.status>=400 && e.status<600 ? e.status : 502;
    console.error("Native bridge request failed:", status, String(e.message).slice(0,200));
    send(res,status,{error:{message: String(e.message).slice(0,260),type:"opencode_native_error",code:status},
      retryAfterMs: status === 429 && Number.isFinite(Number(e.retryAfterMs)) ? Math.max(0,Number(e.retryAfterMs)) : undefined});
  }
});
server.requestTimeout = 0;
server.headersTimeout = 15000;
server.keepAliveTimeout = 5000;
server.listen(PORT,HOST, () => {
  console.log("TopRouter OpenCode native bridge listening on",HOST,PORT);
  officialCliReady().then(ready=>console.log("Official OpenCode CLI authentication ready:", ready)).catch(e=>console.error("Official OpenCode startup error:",e.message));
});
process.on("SIGTERM",()=>{ server.close(); process.exit(0); });
process.on("SIGINT",()=>{ server.close(); process.exit(0); });
