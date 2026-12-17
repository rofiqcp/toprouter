import { spawn } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";
import { access } from "node:fs/promises";
import { constants } from "node:fs";
import { randomUUID } from "node:crypto";
import { BaseExecutor } from "./base.js";
import { readCreditSnapshot, recordCodebuddyCredits } from "../services/usage/codebuddy-cli-credits.js";

const BASE = join(homedir(), ".toprouter", "codebuddy-accounts");
export const CODEBUDDY_CLI = process.env.CODEBUDDY_CLI_PATH || join(homedir(), ".local", "bin", "codebuddy");
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function codebuddyAccountHome(id) {
  if (typeof id !== "string" || !UUID.test(id)) throw new TypeError("Invalid CodeBuddy account ID.");
  return join(BASE, id);
}

// Do not pass router database credentials, API keys, or another account's environment to the CLI.
export function codebuddyEnvironment(home, extra = {}) {
  const env = {};
  for (const key of ["PATH", "LANG", "LC_ALL", "LC_CTYPE", "TZ", "SSL_CERT_FILE", "SSL_CERT_DIR", "NODE_EXTRA_CA_CERTS", "HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY", "http_proxy", "https_proxy", "no_proxy"]) {
    if (process.env[key]) env[key] = process.env[key];
  }
  return {
    ...env, HOME: home, CODEBUDDY_CONFIG_DIR: join(home, ".codebuddy"),
    XDG_CONFIG_HOME: join(home, ".config"), XDG_CACHE_HOME: join(home, ".cache"),
    XDG_DATA_HOME: join(home, ".local", "share"), BROWSER: "/bin/true", NO_COLOR: "1",
    ...extra,
  };
}
export const CODEBUDDY_SAFE_ARGS = [
  "--setting-sources", "user", "--strict-mcp-config", "--mcp-config", '{"mcpServers":{}}', "--tools", "",
];

export function stopCodebuddyProcess(child, signal = "SIGTERM") {
  if (!child?.pid || child.exitCode !== null || child.signalCode !== null) return;
  try { process.kill(-child.pid, signal); } catch { try { child.kill(signal); } catch {} }
}

function messageText(value) {
  if (typeof value === "string") return value;
  if (!Array.isArray(value)) return "";
  return value.map(part => {
    if (typeof part === "string") return part;
    if (part?.type === "text") return part.text || "";
    throw new TypeError("CodeBuddy CLI currently supports text chat only.");
  }).join("\n");
}

export function codebuddyPrompt(body) {
  if (body?.tools?.length) throw new TypeError("CodeBuddy CLI bridge does not support external tool calls.");
  if (!Array.isArray(body?.messages) || !body.messages.length) throw new TypeError("At least one chat message is required.");
  const text = body.messages.map(m => String(m.role || "user").toUpperCase() + ":\n" + messageText(m.content)).join("\n\n");
  if (text.length > 120000) throw new TypeError("CodeBuddy CLI chat input is too long.");
  return text;
}

export function codebuddyRecords(stdout) {
  const text = stdout.trim();
  if (!text) return [];
  try {
    const raw = JSON.parse(text);
    return Array.isArray(raw) ? raw : [raw];
  } catch {
    return text.split("\n").flatMap(line => {
      try { return [JSON.parse(line)]; } catch { return []; }
    });
  }
}

export function parseCodebuddyResult(stdout) {
  const records = codebuddyRecords(stdout);
  if (!records.length) throw new Error("CodeBuddy CLI returned invalid JSON.");
  const result = records.findLast(item => item?.type === "result");
  if (!result || result.is_error || (result.subtype && result.subtype !== "success") || typeof result.result !== "string" || !result.result.trim()) {
    throw new Error("CodeBuddy CLI did not return a successful answer. Check account login, available models and quota.");
  }
  return { text: result.result, usage: result.usage || {} };
}

export async function runCodebuddyCli({ accountId, model, body, signal }) {
  const home = codebuddyAccountHome(accountId);
  await access(join(home, ".codebuddy"), constants.R_OK);
  await access(CODEBUDDY_CLI, constants.X_OK);
  const prompt = codebuddyPrompt(body);
  if (model && !/^[\w.-]+$/.test(model)) throw new TypeError("Invalid CodeBuddy model.");
  if (signal?.aborted) throw new DOMException("Request aborted", "AbortError");
  const args = [
    ...CODEBUDDY_SAFE_ARGS, "--print", "--output-format", "stream-json", "--verbose",
    "--max-turns", "1", "--no-session-persistence", "--permission-mode", "dontAsk",
    ...(model ? ["--model", model] : []),
  ];
  return await new Promise((resolve, reject) => {
    const child = spawn(CODEBUDDY_CLI, args, {
      cwd: home, env: codebuddyEnvironment(home), detached: true, stdio: ["pipe", "pipe", "pipe"],
    });
    let output = "", stderr = "", done = false, terminationTimer;
    const terminate = () => {
      stopCodebuddyProcess(child);
      if (!terminationTimer) terminationTimer = setTimeout(() => stopCodebuddyProcess(child, "SIGKILL"), 1500);
    };
    const timeout = setTimeout(terminate, 120000);
    const settle = (error, result) => {
      if (done) return;
      done = true;
      clearTimeout(timeout);
      clearTimeout(terminationTimer);
      signal?.removeEventListener("abort", terminate);
      error ? reject(error) : resolve(result);
    };
    signal?.addEventListener("abort", terminate, { once: true });
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", data => {
      output += data;
      if (Buffer.byteLength(output) > 8 * 1024 * 1024) terminate();
    });
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", chunk => { stderr = (stderr + chunk).slice(-4096); });
    child.stdin.on("error", () => {});
    child.on("error", () => settle(new Error("Unable to start CodeBuddy CLI.")));
    child.on("close", async code => {
      // The terminal snapshot is authoritative. Never add stage or delta events
      // to it. An errored turn may still have paid consumption.
      const records = codebuddyRecords(output);
      const terminal = records.findLast(item => item?.type === "result");
      const snapshot = readCreditSnapshot(terminal) || readCreditSnapshot(records.findLast(
        item => item?.type === "system" && item.subtype === "usage_update" &&
          item?._meta?.["codebuddy.ai/turnUsage"]?.kind === "snapshot"
      ));
      try { await recordCodebuddyCredits(home, snapshot); }
      catch { console.warn("[codebuddy] Unable to store reported credit usage."); }
      if (signal?.aborted) return settle(new DOMException("Request aborted", "AbortError"));
      if (!terminal && /(?:sign in|log in|login|authentication|登录|登陆)/i.test(stderr))
        return settle(new Error("CodeBuddy CLI account is not signed in."));
      if (code !== 0) return settle(new Error("CodeBuddy CLI failed. Check account login, model and quota."));
      try { settle(null, parseCodebuddyResult(output)); } catch (error) { settle(error); }
    });
    child.stdin.end(prompt);
  });
}

export class CodebuddyLocalExecutor extends BaseExecutor {
  constructor() {
    super("codebuddy", { format: "openai", baseUrl: "local:codebuddy" });
    this.noAuth = true;
  }

  async execute({ model, body, stream, signal, credentials }) {
    const meta = { url: "local:codebuddy", headers: {}, transformedBody: { model }, responseFormat: "openai" };
    try {
      const accountId = credentials?.providerSpecificData?.codebuddyAccountId;
      if (!accountId) return { ...meta, response: Response.json({ error: { message: "Connect a CodeBuddy CLI account first." } }, { status: 401 }) };
      const output = await runCodebuddyCli({ model, body, signal, accountId });
      const id = "chatcmpl-codebuddy-" + randomUUID(), created = Math.floor(Date.now() / 1000);
      const prompt_tokens = Number(output.usage.input_tokens || 0);
      const completion_tokens = Number(output.usage.output_tokens || 0);
      const usage = { prompt_tokens, completion_tokens, total_tokens: Number(output.usage.total_tokens || prompt_tokens + completion_tokens) };
      if (stream) {
        const chunk = (delta, finish_reason = null) => ({ id, object: "chat.completion.chunk", created, model, choices: [{ index: 0, delta, finish_reason }] });
        const events = [chunk({ role: "assistant" }), chunk({ content: output.text }), chunk({}, "stop"),
          { id, object: "chat.completion.chunk", created, model, choices: [], usage }];
        const response = new Response(events.map(event => "data: " + JSON.stringify(event) + "\n\n").join("") + "data: [DONE]\n\n", {
          headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-cache" },
        });
        return { ...meta, response };
      }
      return { ...meta, response: Response.json({ id, object: "chat.completion", created, model, choices: [{ index: 0, message: { role: "assistant", content: output.text }, finish_reason: "stop" }], usage }) };
    } catch (error) {
      return { ...meta, response: Response.json({ error: { message: error.message, type: "codebuddy_cli_error" } }, { status: error instanceof TypeError ? 400 : /not signed in/.test(error.message) ? 401 : 502 }) };
    }
  }
}
