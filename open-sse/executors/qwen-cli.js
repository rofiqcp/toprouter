import { spawn } from "node:child_process";
import { readFile, access } from "node:fs/promises";
import { constants } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { BaseExecutor } from "./base.js";

const QWEN_ACCOUNTS_DIR = join(homedir(), ".toprouter", "qwen-accounts");
const VALID_ACCOUNT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function accountHome(accountId) {
  if (accountId == null) return join(homedir(), ".qwen");
  if (typeof accountId !== "string" || !VALID_ACCOUNT_ID.test(accountId)) {
    throw new TypeError("Invalid Qwen CLI connection account ID.");
  }
  return join(QWEN_ACCOUNTS_DIR, accountId);
}
const QWEN_PATH = process.env.QWEN_CLI_PATH || join(homedir(), ".local", "bin", "qwen");
const MAX_OUTPUT_BYTES = 8 * 1024 * 1024;
const MAX_INPUT_CHARS = 120000;
const TIMEOUT_MS = 120000;

// Hermes owns tool execution. Hide Qwen Code's native tool declarations so the
// subscription CLI acts as a text model rather than trying to execute them.
// Plan-mode approval and a small tool-call budget also limit unexpected CLI behavior.
const QWEN_INTERNAL_TOOLS = [
  "exec", "edit", "write_file", "read_file", "zoom_image", "grep_search",
  "glob", "run_shell_command", "todo_write", "save_memory", "manage_memory",
  "search_memory", "agent", "skill", "exit_plan_mode", "enter_plan_mode",
  "web_fetch", "web_search", "image_gen", "list_directory", "lsp",
  "ask_user_question", "cron_create", "cron_list", "cron_delete", "autofix_pr",
  "loop_wakeup", "create_sub_session", "list_agents", "task_stop",
  "task_create", "task_update", "task_list", "team_create", "team_delete",
  "team_plan_approval", "request_shutdown", "send_message",
  "structured_output", "monitor", "notebook_edit", "tool_call",
  "tool_search", "read_mcp_resource", "advisor", "enter_worktree",
  "exit_worktree", "workflow", "artifact", "record_artifact",
  "record_source", "report_findings", "get_goal", "update_goal",
  "omni_downsample_image", "omni_downscale_video",
  "omni_downsample_audio", "omni_extract_keyframes",
  "omni_extract_audio", "omni_clip_video", "omni_convert_image",
  "omni_transcribe_audio", "omni_clip_image", "omni_clip_audio",
  "omni_caption_image", "omni_caption_audio", "omni_ocr_image",
  "omni_understand_video_segments", "omni_recall_media_memory",
  "propose_goal", "display_image",
];
const API_SYSTEM_PROMPT = [
  "You are a language model serving an OpenAI-compatible chat API.",
  "Do not invoke Qwen Code internal tools. They are unavailable in this session.",
  "Follow the conversation and external function-call response protocol supplied in the input.",
  "When external tools are listed, request them by returning the prescribed JSON; never pretend to execute them.",
].join(" ");


export async function getLocalQwenStatus({ accountId = null } = {}) {
  const home = accountHome(accountId);
  try {
    await access(QWEN_PATH, constants.X_OK);
    const [auth, settings] = await Promise.all([
      readFile(join(home, "subscription_credentials.json"), "utf8").then(JSON.parse),
      readFile(join(home, "settings.json"), "utf8").then(JSON.parse),
    ]);
    const models = (auth.models || []).filter((id) => typeof id === "string" && /^[\w.-]+$/.test(id));
    return {
      ready: settings.security?.auth?.selectedType === "qwen-subscription"
        && !!auth.tokens?.refresh_token && models.length > 0,
      models,
    };
  } catch {
    return { ready: false, models: [] };
  }
}

function getText(content) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.map((part) => {
    if (typeof part === "string") return part;
    if (part?.type === "text") return part.text || "";
    throw new TypeError("Qwen CLI subscription bridge currently accepts text content only.");
  }).filter(Boolean).join("\n");
}

function buildPrompt(body) {
  const messages = Array.isArray(body.messages) ? body.messages : [];
  if (!messages.length) throw new TypeError("At least one chat message is required.");

  const definitions = Array.isArray(body.tools) ? body.tools : [];
  const allowedTools = new Map();
  for (const tool of definitions) {
    const fn = tool?.type === "function" ? tool.function : null;
    if (!fn || typeof fn.name !== "string" || !/^[a-zA-Z_][\w.-]{0,127}$/.test(fn.name)) {
      throw new TypeError("Qwen CLI bridge requires valid OpenAI function tool definitions.");
    }
    allowedTools.set(fn.name, {
      name: fn.name,
      description: typeof fn.description === "string" ? fn.description : "",
      parameters: fn.parameters && typeof fn.parameters === "object"
        ? fn.parameters : { type: "object", properties: {} },
    });
  }

  const choice = body.tool_choice;
  const toolUseAllowed = allowedTools.size > 0 && choice !== "none";
  const forcedName = choice?.type === "function" ? choice.function?.name : null;
  if (forcedName && !allowedTools.has(forcedName)) throw new TypeError("Unknown required Qwen CLI tool.");
  if (choice === "required" && !toolUseAllowed) throw new TypeError("Required tool choice has no available tools.");

  const history = messages.map((message) => {
    const role = String(message.role || "user").toUpperCase();
    const content = getText(message.content);
    if (message.role === "tool") {
      return "TOOL RESULT (name=" + String(message.name || "unknown") +
        ", call_id=" + String(message.tool_call_id || "unknown") + "):\n" + content;
    }
    const calls = Array.isArray(message.tool_calls)
      ? message.tool_calls.filter((call) => call?.type === "function").map((call) => ({
        id: call.id, name: call.function?.name, arguments: call.function?.arguments,
      })) : [];
    const legacyCall = message.function_call ? [{
      name: message.function_call.name, arguments: message.function_call.arguments,
    }] : [];
    const callHistory = [...calls, ...legacyCall];
    return role + ":\n" + content +
      (callHistory.length ? "\nTOOL_CALLS:\n" + JSON.stringify(callHistory) : "");
  }).join("\n\n");

  let protocol = "";
  if (toolUseAllowed) {
    const instruction = forcedName
      ? "You MUST call the function named " + forcedName + "."
      : choice === "required"
        ? "You MUST request at least one tool call."
        : "Choose whether to call a tool or answer directly.";
    protocol = [
      "SYSTEM (EXTERNAL FUNCTION CALLING PROTOCOL):",
      "You are an assistant using a remote client that executes tools. The tools listed here are NOT internal CLI tools.",
      instruction,
      "When using a tool, respond with exactly one JSON object of the form:",
      '{"tool_calls":[{"name":"tool_name","arguments":{"parameter":"value"}}]}',
      'When answering without tools, respond with exactly one JSON object: {"content":"your answer"}',
      "Return JSON only: no code fences, analysis, extra prose, or fabricated tool results.",
      "Arguments MUST be a JSON object matching the tool parameters. Use only the provided tool names.",
      "Tool results arrive later as TOOL RESULT messages. Never claim a tool was executed until its result arrives.",
      "AVAILABLE TOOLS:",
      JSON.stringify([...allowedTools.values()]),
    ].join("\n") + "\n\n";
  }

  const prompt = protocol + history + "\n\nASSISTANT:\n";
  if (prompt.length > MAX_INPUT_CHARS) throw new TypeError("Chat exceeds the Qwen CLI bridge input limit.");
  return { prompt, allowedTools: toolUseAllowed ? allowedTools : new Map(), forcedName,
    mustCall: choice === "required" || !!forcedName };
}

function toolReplySchema(allowedTools, mustCall, forcedName) {
  const names = forcedName ? [forcedName] : [...allowedTools.keys()];
  return {
    type: "object",
    properties: {
      content: { type: "string" },
      tool_calls: {
        type: "array",
        minItems: mustCall ? 1 : 0,
        items: {
          type: "object",
          properties: {
            name: { type: "string", enum: names },
            arguments: { type: "object" },
          },
          required: ["name", "arguments"],
          additionalProperties: false,
        },
      },
    },
    required: mustCall ? ["tool_calls"] : ["content", "tool_calls"],
    additionalProperties: false,
  };
}

function parseToolReply(text, allowedTools, forcedName) {
  if (!allowedTools.size) return { text, toolCalls: [] };
  const raw = text.trim().replace(/^\`\`\`(?:json)?\s*/i, "").replace(/\s*\`\`\`$/, "").trim();
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { text, toolCalls: [] };
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { text, toolCalls: [] };
  }
  const calls = parsed.tool_calls;
  if (Array.isArray(calls) && calls.length) {
    const toolCalls = calls.map((entry) => {
      const call = entry?.function || entry;
      const name = call?.name;
      if (!allowedTools.has(name) || (forcedName && name !== forcedName)) {
        throw new Error("Qwen CLI proposed an unavailable external tool.");
      }
      let args = call.arguments;
      if (typeof args === "string") {
        try { args = JSON.parse(args); } catch { throw new Error("Qwen CLI returned invalid tool arguments JSON."); }
      }
      if (args == null) args = {};
      if (typeof args !== "object" || Array.isArray(args)) {
        throw new Error("Qwen CLI tool arguments must be a JSON object.");
      }
      const schema = allowedTools.get(name).parameters;
      for (const key of schema.required || []) {
        if (!Object.hasOwn(args, key)) {
          throw new Error("Qwen CLI omitted required tool argument: " + key);
        }
      }
      for (const [key, value] of Object.entries(args)) {
        const property = schema.properties?.[key];
        if (!property) continue;
        const type = Array.isArray(property.type) ? property.type : [property.type];
        if (type.some(Boolean) && !type.some((kind) => (
          kind === "null" ? value === null
          : kind === "array" ? Array.isArray(value)
          : kind === "integer" ? Number.isInteger(value)
          : kind === "number" ? typeof value === "number"
          : kind === "object" ? value !== null && typeof value === "object" && !Array.isArray(value)
          : typeof value === kind
        ))) {
          throw new Error("Qwen CLI returned invalid type for tool argument: " + key);
        }
        if (Array.isArray(property.enum) && !property.enum.includes(value)) {
          throw new Error("Qwen CLI returned invalid enum for tool argument: " + key);
        }
      }
      return {
        id: "call_" + randomUUID().replaceAll("-", ""),
        type: "function",
        function: { name, arguments: JSON.stringify(args) },
      };
    });
    return { text: typeof parsed.content === "string" ? parsed.content : null, toolCalls };
  }
  if (typeof parsed.content === "string") return { text: parsed.content, toolCalls: [] };
  return { text, toolCalls: [] };
}

function recoverPlainTextFromStructuredError(stdout) {
  let events;
  try {
    const parsed = JSON.parse(stdout.trim());
    events = Array.isArray(parsed) ? parsed : [parsed];
  } catch {
    return null;
  }
  const result = events.findLast((entry) => entry?.type === "result");
  if (result?.subtype !== "error_during_execution" ||
      !String(result.error?.message || "").startsWith("Model produced plain text instead of calling the structured_output tool")) {
    return null;
  }
  const assistant = events.filter((entry) => entry?.type === "assistant").findLast((entry) => {
    const content = entry.message?.content;
    return typeof content === "string" || (Array.isArray(content) &&
      content.some((part) => part?.type === "text" && part.text));
  });
  const content = assistant?.message?.content;
  const text = typeof content === "string" ? content
    : Array.isArray(content) ? content.filter((part) => part?.type === "text")
      .map((part) => part.text || "").join("") : "";
  return text.trim() ? { text, usage: result.usage || {}, toolCalls: [] } : null;
}

function extractResult(stdout) {
  const trimmed = stdout.trim();
  let data;
  try {
    data = JSON.parse(trimmed);
  } catch {
    throw new Error("Qwen CLI returned unreadable JSON output.");
  }
  const events = Array.isArray(data) ? data : [data];
  const result = events.findLast((entry) => entry?.type === "result");
  if (!result || result.is_error || result.subtype !== "success") {
    const reason = result?.error || result?.result || "Qwen CLI did not complete successfully.";
    throw new Error(String(reason).slice(0, 400));
  }
  const text = String(result.result || "");
  if (!text.trim()) throw new Error("Qwen CLI returned an empty response.");
  return { text, usage: result.usage || {} };
}

export async function runQwenCli({ model, body, signal, accountId = null }) {
  const home = accountHome(accountId);
  const status = await getLocalQwenStatus({ accountId });
  if (!status.ready) throw new Error("Qwen CLI subscription is not signed in on this server. Run qwen and select /auth > Qwen Account with Subscription.");
  if (!status.models.includes(model)) throw new TypeError("Model not available on the local Qwen subscription: " + model);
  const { prompt, allowedTools, forcedName, mustCall } = buildPrompt(body);
  const args = [
    "--prompt", " ",
    "--auth-type", "qwen-subscription",
    "--model", model,
    "--bare",
    "--safe-mode",
    "--approval-mode", "plan",
    "--system-prompt", API_SYSTEM_PROMPT,
    "--chat-recording", "false",
    "--max-tool-calls", "3",
    "--max-wall-time", "110s",
    "--output-format", "json",
    ...(allowedTools.size
      ? ["--json-schema", JSON.stringify(toolReplySchema(allowedTools, mustCall, forcedName))]
      : []),
    ...QWEN_INTERNAL_TOOLS
      .filter((name) => !allowedTools.size || name !== "structured_output")
      .flatMap((name) => ["--exclude-tools", name]),
  ];
  return await new Promise((resolve, reject) => {
    const child = spawn(QWEN_PATH, args, {
      cwd: process.cwd(),
      stdio: ["pipe", "pipe", "pipe"],
      env: { ...process.env, NO_COLOR: "1", ...(accountId ? { QWEN_HOME: home } : {}) },
    });
    let stdout = "";
    let stderr = "";
    let closed = false;
    const settle = (err, result) => {
      if (closed) return;
      closed = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      if (err) reject(err);
      else resolve(result);
    };
    const onAbort = () => child.kill("SIGTERM");
    if (signal?.aborted) onAbort();
    signal?.addEventListener("abort", onAbort, { once: true });
    const timer = setTimeout(() => child.kill("SIGTERM"), TIMEOUT_MS);
    child.stdout.on("data", (chunk) => {
      stdout += chunk.toString("utf8");
      if (Buffer.byteLength(stdout) > MAX_OUTPUT_BYTES) child.kill("SIGTERM");
    });
    child.stderr.on("data", (chunk) => {
      stderr = (stderr + chunk.toString("utf8")).slice(-8192);
    });
    child.on("error", (error) => settle(new Error("Unable to launch Qwen CLI: " + error.message)));
    child.on("close", (code) => {
      if (signal?.aborted) return settle(new DOMException("Request aborted", "AbortError"));
      if (code !== 0) {
        // Qwen sometimes answers simple questions as ordinary text despite
        // --json-schema. Preserve that valid answer when tool use is optional.
        if (allowedTools.size) {
          const fallback = recoverPlainTextFromStructuredError(stdout);
          if (fallback) {
            const parsed = parseToolReply(fallback.text, allowedTools, forcedName);
            if (!mustCall || parsed.toolCalls.length) {
              return settle(null, { ...fallback, ...parsed });
            }
          }
        }
        let diagnostic = "";
        let statusHint = null;
        try {
          const parsedOut = JSON.parse(stdout.trim());
          const outEvents = Array.isArray(parsedOut) ? parsedOut : [parsedOut];
          const errEntry = outEvents.findLast((e) => e?.is_error || e?.error || e?.subtype?.startsWith("error"));
          const rawReason = errEntry?.error?.message || errEntry?.error || errEntry?.result || "";
          if (typeof rawReason === "string" && rawReason.trim()) {
            diagnostic = rawReason.trim().slice(0, 320);
          }
        } catch { /* ignore non-JSON stdout */ }
        if (!diagnostic) {
          const stderrLines = stderr.trim().split(/\r?\n/).reverse();
          for (const ln of stderrLines) {
            const trimmedLn = ln.trim();
            if (!trimmedLn.startsWith("{")) continue;
            try {
              const details = JSON.parse(trimmedLn).error;
              if (details?.type === "FatalBudgetExceededError") {
                diagnostic = "The Qwen CLI native-tool or wall-time budget was exceeded.";
              } else if (details?.type === "FatalAuthenticationError") {
                diagnostic = "Qwen subscription authentication failed.";
                statusHint = 401;
              } else if (typeof details?.message === "string" && details.message.trim()) {
                diagnostic = details.message.trim().slice(0, 320);
              }
              if (diagnostic) break;
            } catch { /* ignore */ }
          }
        }
        if (!diagnostic) {
          const apiMatch = (stdout + "\n" + stderr).match(/\[API Error:\s*([^\]\r\n]{5,300})\]/i);
          if (apiMatch) diagnostic = apiMatch[1].trim();
        }
        if (/used up your .*credits|quota|rate.?limit|too many requests/i.test(diagnostic)) {
          statusHint = 429;
        } else if (/authentication|unauthorized|not signed in|invalid.*token/i.test(diagnostic)) {
          statusHint = 401;
        }
        const errObj = new Error("Qwen CLI exited with code " + code + ". " +
          (diagnostic || "Check local Qwen CLI availability and subscription status."));
        if (statusHint) errObj.status = statusHint;
        return settle(errObj);
      }
      try {
        const result = extractResult(stdout);
        settle(null, { ...result, ...parseToolReply(result.text, allowedTools, forcedName) });
      } catch (error) { settle(error); }
    });
    child.stdin.on("error", () => {});
    child.stdin.end(prompt);
  });
}

export class QwenCliExecutor extends BaseExecutor {
  constructor() {
    super("qwen-cli", { format: "openai", baseUrl: "local:qwen-cli" });
    this.noAuth = true; // The official CLI owns OAuth token refresh.
  }

  async execute({ model, body, stream, signal, credentials }) {
    let output;
    try {
      output = await runQwenCli({ model, body, signal, accountId: credentials?.providerSpecificData?.qwenAccountId || null });
    } catch (error) {
      const status = error?.status || (error instanceof TypeError ? 400 : /not signed in|authentication failed/i.test(error.message) ? 401 : /used up your .*credits|quota|rate.?limit/i.test(error.message) ? 429 : 502);
      return {
        response: new Response(JSON.stringify({ error: { message: error.message, type: "qwen_cli_error" } }), {
          status, headers: { "Content-Type": "application/json" },
        }),
        url: "local:qwen-cli", headers: {}, transformedBody: { model },
        responseFormat: "openai",
      };
    }
    const id = "chatcmpl-qwen-" + randomUUID();
    const created = Math.floor(Date.now() / 1000);
    const usage = {
      prompt_tokens: Number(output.usage.input_tokens || 0),
      completion_tokens: Number(output.usage.output_tokens || 0),
      total_tokens: Number(output.usage.total_tokens || 0),
    };
    const toolCalls = output.toolCalls || [];
    const hasToolCalls = toolCalls.length > 0;
    const finishReason = hasToolCalls ? "tool_calls" : "stop";
    let response;
    if (stream) {
      const chunk = (delta, reason = null) => JSON.stringify({
        id, object: "chat.completion.chunk", created, model,
        choices: [{ index: 0, delta, finish_reason: reason }],
      });
      const parts = [chunk({ role: "assistant" })];
      if (hasToolCalls) {
        if (output.text) parts.push(chunk({ content: output.text }));
        for (const [index, call] of toolCalls.entries()) {
          parts.push(chunk({ tool_calls: [{ index, id: call.id, type: "function",
            function: { name: call.function.name, arguments: "" } }] }));
          parts.push(chunk({ tool_calls: [{ index, function: { arguments: call.function.arguments } }] }));
        }
      } else {
        parts.push(chunk({ content: output.text }));
      }
      parts.push(chunk({}, finishReason));
      parts.push(JSON.stringify({ id, object: "chat.completion.chunk", created, model, choices: [], usage }));
      const sse = parts.map((part) => "data: " + part + "\n\n").join("") + "data: [DONE]\n\n";
      response = new Response(sse, { headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-cache" } });
    } else {
      response = new Response(JSON.stringify({
        id, object: "chat.completion", created, model,
        choices: [{ index: 0, message: {
          role: "assistant", content: output.text,
          ...(hasToolCalls ? { tool_calls: toolCalls } : {}),
        }, finish_reason: finishReason }],
        usage,
      }), { headers: { "Content-Type": "application/json" } });
    }
    return { response, url: "local:qwen-cli", headers: {}, transformedBody: { model }, responseFormat: "openai" };
  }
}