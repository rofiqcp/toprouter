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
async function runOfficialCli(model, message) {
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
  }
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

async function generate(body) {
  const model = await safeModel(body.model);
  if (body.tool_choice === "required" || (typeof body.tool_choice === "object" && body.tool_choice)) {
    throw Object.assign(new Error("Text-only OpenCode bridge does not support required tool calls"), { status: 422 });
  }
  const message = textFrom(body.messages);
  // Tool permission prompts are automatically rejected by the official
  // non-interactive CLI. Never enable --auto for untrusted HTTP requests.
  const text = await runOfficialCli(model, message);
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
      activeRequests:busy });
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
    console.error("Native bridge request failed:", status, String(e.message).slice(0,200));
    send(res,status,{error:{message: String(e.message).slice(0,260),type:"opencode_native_error",code:status},
      retryAfterMs: status === 429 && Number.isFinite(Number(e.retryAfterMs)) ? Math.max(0,Number(e.retryAfterMs)) : undefined});
  }
});
server.listen(PORT,HOST, () => {
  console.log("TopRouter OpenCode native bridge listening on",HOST,PORT);
  officialCliReady().then(ready=>console.log("Official OpenCode CLI authentication ready:", ready)).catch(e=>console.error("Official OpenCode startup error:",e.message));
});
process.on("SIGTERM",()=>{ server.close(); process.exit(0); });
process.on("SIGINT",()=>{ server.close(); process.exit(0); });
