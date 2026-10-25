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
const UPSTREAM = "http://127.0.0.1:24190";
const SECRET_FILE = "/home/sirobo/.config/opencode/toprouter-native-bridge-secret.json";
const EXECUTABLE = "/home/sirobo/.local/bin/opencode";
const WORKSPACE = "/home/sirobo/tools/opencode-v2/workspace-test";
const secrets = JSON.parse(fs.readFileSync(SECRET_FILE, "utf8"));
const QUOTA_FILE = "/home/sirobo/.config/opencode/toprouter-native-bridge-quota.json";
let quotaUntil = 0;
try {
  const saved = JSON.parse(fs.readFileSync(QUOTA_FILE, "utf8"));
  quotaUntil = Number.isFinite(saved.until) ? Math.max(0, saved.until) : 0;
} catch {}
function recordQuotaLimit(retryAfterMs = 900000) {
  const delay = Number.isFinite(Number(retryAfterMs))
    ? Math.max(60000, Math.min(24 * 60 * 60 * 1000, Number(retryAfterMs)))
    : 900000;
  quotaUntil = Math.max(quotaUntil, Date.now() + delay);
  const tmp = QUOTA_FILE + "." + process.pid + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify({ until: quotaUntil }), { mode: 0o600 });
  fs.renameSync(tmp, QUOTA_FILE);
}
const ALLOW = new Set([
  "beam-free", "flint-40b-free", "mimo-v2.6-flash-free",
  "nemotron-3.5-super-vl-free", "nemotron-3.5-lightning-free",
  "nemotron-3-ultra-free", "deepseek-v4.1-flash-free",
  "glm-5.3-flash-free", "big-pickle",
]);
const BASIC = "Basic " + Buffer.from("opencode:" + secrets.serverPassword).toString("base64");
let native = null;
let busy = 0;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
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
async function requestNative(path, method = "GET", body = undefined, ms = 10000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    const response = await fetch(UPSTREAM + path, {
      method, headers: { Authorization: BASIC, "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal,
    });
    const value = await response.text();
    let data;
    try { data = JSON.parse(value); } catch { data = { raw: value.slice(0, 500) }; }
    if (!response.ok) {
      const error = new Error(typeof data?.message === "string" ? data.message : "Official OpenCode service returned HTTP " + response.status);
      error.status = response.status;
      error.details = data;
      throw error;
    }
    return data;
  } finally { clearTimeout(timer); }
}
async function nativeReady() {
  try { const x = await requestNative("/api/info", "GET", undefined, 3500); return !!x?.version; }
  catch { return false; }
}
function startNative() {
  if (native) return;
  native = spawn(EXECUTABLE, ["serve", "--hostname", HOST, "--port", "24190"], {
    cwd: WORKSPACE, env: { ...process.env, OPENCODE_SERVER_PASSWORD: secrets.serverPassword },
    stdio: ["ignore", "ignore", "pipe"],
  });
  native.stderr.on("data", (chunk) => {
    // Do not print the password or token from native process logs.
    const t = String(chunk).replace(/(password|token)\s+\S+/gi, "$1 [REDACTED]");
    if (/error|failed|EADDRINUSE/i.test(t)) process.stderr.write(t.slice(0, 320));
  });
  native.on("error", (err) => { native = null; console.error("OpenCode subprocess error:", err.code || err.message); });
  native.on("exit", (code) => { native = null; console.error("OpenCode subprocess exited:", code); });
}
async function ensureNative() {
  if (await nativeReady()) return;
  startNative();
  for (let i=0; i<30; i++) {
    await sleep(250);
    if (await nativeReady()) return;
  }
  throw new Error("Official OpenCode local server is not ready");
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
function safeModel(value) {
  const id = String(value || "").replace(/^((?:oc|opencode)\/)/, "").replace(/\([^)]+\)$/, "");
  if (!ALLOW.has(id)) throw Object.assign(new Error("This model is not an approved free chat model"), { status: 400 });
  return id;
}
function assistantFromContext(context) {
  const msgs = context?.data || [];
  if (!Array.isArray(msgs)) return null;
  const a = [...msgs].reverse().find(x => x?.type === "assistant" && x.finish);
  if (!a) return null;
  const text = Array.isArray(a.content) ? a.content.filter(x => x?.type === "text").map(x => x.text || "").join("") : "";
  return { text, finish: a.finish, model: a.model, cost: a.cost || 0, error: a.error || null };
}
async function generate(body) {
  if (quotaUntil > Date.now()) {
    const e = new Error("Official OpenCode Free quota is exhausted; no inference request was sent. Retry after the upstream cooldown.");
    e.status = 429;
    e.retryAfterMs = quotaUntil - Date.now();
    throw e;
  }
  const model = safeModel(body.model);
  if (body.tool_choice === "required" || (typeof body.tool_choice === "object" && body.tool_choice)) {
    throw Object.assign(new Error("Native bridge does not support required tool calls"), { status: 422 });
  }
  const message = textFrom(body.messages);
  await ensureNative();
  const created = await requestNative("/api/session", "POST", {
    title: "TopRouter OpenCode Free",
    location: { directory: WORKSPACE },
    // Session-scoped tool restrictions; V2 agent internals still need to run.
    // The adapter accepts text prompts only, never privileged tool instructions.
    permissions: [
      ...["shell", "read", "edit", "glob", "grep", "subagent", "skill",
          "webfetch", "websearch", "external_directory", "execute",
          "opencode_list_mcp_resources", "opencode_read_mcp_resource"]
        .map(action => ({ action, resource: "*", effect: "deny" })),
    ],
  }, 12000);
  const sid = created?.data?.id;
  if (!sid || !/^ses_[A-Za-z0-9_-]+$/.test(sid)) throw new Error("OpenCode session creation failed");
  try {
    await requestNative("/api/session/" + sid + "/model", "POST", {
      model: { providerID: "opencode", id: model },
    }, 10000);
    await requestNative("/api/session/" + sid + "/prompt", "POST", {
      text: message, resume: true,
    }, 15000);
    const deadline = Date.now() + 85000;
    while (Date.now() < deadline) {
      await sleep(650);
      const ctx = await requestNative("/api/session/" + sid + "/context", "GET", undefined, 11000);
      const assistant = assistantFromContext(ctx);
      if (assistant) {
        if (assistant.finish === "error") {
          const upstreamError = assistant.error || {};
          const status = Number(upstreamError.status);
          const e = new Error(String(upstreamError.message || "Official OpenCode inference failed").slice(0,260));
          e.status = status === 429 ? 429 : status >= 400 && status < 600 ? status : 502;
          e.retryAfterMs = upstreamError.retryAfterMs;
          throw e;
        }
        if (assistant.finish !== "stop" && assistant.finish !== "length") {
          throw Object.assign(new Error("Official OpenCode finished with " + assistant.finish), { status: 502 });
        }
        if (!assistant.text) throw Object.assign(new Error("Official OpenCode returned no assistant text"), { status: 502 });
        return { model, text: assistant.text, cost: assistant.cost };
      }
      const last = (ctx?.data || []).at(-1);
      if (last?.type === "idle") {
        const error = JSON.stringify(last.outcome || {}).slice(0, 320);
        throw Object.assign(new Error("OpenCode request ended without assistant response: " + error), { status: 502 });
      }
    }
    throw Object.assign(new Error("Official OpenCode model response timed out"), { status: 504 });
  } finally {
    // Session history is not needed for OpenAI-compatible stateless requests.
    requestNative("/api/session/" + sid, "DELETE", undefined, 7000).catch(()=>{});
  }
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
    const ready = await nativeReady();
    send(res, ready ? 200 : 503, { bridge:true, officialOpenCodeReady:ready, version:"v2",
      activeRequests:busy, freeQuotaLimited:quotaUntil > Date.now(),
      retryAfterMs:Math.max(0, quotaUntil - Date.now()) });
    return;
  }
  if (req.url !== "/zen/v1/chat/completions" || req.method !== "POST") { send(res,404,{ error: {message:"Not found"} }); return; }
  if (!authorized(req)) { send(res,401,{ error:{ message:"Internal bridge authentication required" } }); return; }
  if (busy >= 2) { send(res,429,{error:{message:"Local OpenCode native concurrency limit; retry later"}}); return; }
  let chunks=[], size=0;
  try {
    for await (const chunk of req) {
      size += chunk.length;
      if (size > 1024*1024) throw Object.assign(new Error("Request too large"), {status:413});
      chunks.push(chunk);
    }
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    busy++;
    try {
      const out = await generate(body);
      if (body.stream) {
        res.writeHead(200, {"Content-Type":"text/event-stream; charset=utf-8","Cache-Control":"no-store","Connection":"keep-alive"});
        res.end(completion(out.model,out.text,true));
      } else send(res,200,completion(out.model,out.text,false));
    } finally { busy--; }
  } catch (e) {
    const status = Number.isInteger(e.status) && e.status>=400 && e.status<600 ? e.status : 502;
    if (status === 429) {
      try { recordQuotaLimit(e.retryAfterMs); } catch (saveError) {
        console.error("Could not persist OpenCode free cooldown", saveError.code || saveError.message);
      }
    }
    console.error("Native bridge request failed:", status, String(e.message).slice(0,200));
    send(res,status,{error:{message: String(e.message).slice(0,260),type:"opencode_native_error",code:status},
      retryAfterMs: status === 429 ? Math.max(0,quotaUntil-Date.now()) : undefined});
  }
});
server.listen(PORT,HOST, () => {
  console.log("TopRouter OpenCode native bridge listening on",HOST,PORT);
  ensureNative().then(()=>console.log("Official OpenCode V2 API authenticated and ready")).catch(e=>console.error("Official OpenCode startup error:",e.message));
});
process.on("SIGTERM",()=>{ server.close(); if (native) native.kill("SIGTERM"); process.exit(0); });
process.on("SIGINT",()=>{ server.close(); if (native) native.kill("SIGTERM"); process.exit(0); });
