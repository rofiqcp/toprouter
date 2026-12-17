import { register } from "../index.js";
import { FORMATS } from "../formats.js";
import { GEMINI_ROLE, OPENAI_FINISH, GEMINI_FINISH } from "../schema/index.js";
import { extractReasoningText } from "../concerns/reasoning.js";

// Convert OpenAI SSE chunk to Antigravity SSE format
// Real Antigravity format:
//   data: {"response":{"candidates":[{"content":{"role":"model","parts":[...]}, "finishReason":"STOP"}], "usageMetadata":{...}, "modelVersion":"...", "responseId":"..."}}
// Tool calls: OpenAI sends incremental args across chunks → accumulate and emit ONCE at finish
export function openaiToAntigravityResponse(chunk, state) {
  if (!chunk) return null;

  const choice = chunk.choices?.[0];
  if (!choice) {
    if (chunk.usage) {
      state._usage = chunk.usage;
    }
    return null;
  }

  const delta = choice.delta || {};
  const finishReason = choice.finish_reason;

  // Init state
  if (!state._toolCallAccum) state._toolCallAccum = {};
  if (!state._responseId) state._responseId = chunk.id || `resp_${Date.now()}`;
  if (!state._modelVersion) state._modelVersion = chunk.model || "";

  const parts = [];

  // Thinking/reasoning → thought part (reasoning_content, plus the vendor
  // aliases `reasoning` / `reasoning_details[]` some lanes — OpenCode Free's
  // MiMo route — stream instead; same extraction the Claude/Responses
  // translators use, so an alias-only chunk is not dropped as empty)
  const reasoningText = extractReasoningText(delta);
  if (reasoningText) {
    parts.push({ thought: true, text: reasoningText });
  }

  // Text content
  if (delta.content) {
    parts.push({ text: delta.content });
  }

  // Accumulate tool calls silently (no emit until finish)
  if (delta.tool_calls) {
    for (const tc of delta.tool_calls) {
      const idx = tc.index ?? 0;
      if (!state._toolCallAccum[idx]) {
        state._toolCallAccum[idx] = { id: "", name: "", arguments: "" };
      }
      const accum = state._toolCallAccum[idx];
      if (tc.id) accum.id = tc.id;
      if (tc.function?.name) accum.name += tc.function.name;
      if (tc.function?.arguments) accum.arguments += tc.function.arguments;
    }
    // Skip emit — wait for finish_reason
    if (parts.length === 0 && !finishReason) return null;
  }

  // On finish, emit accumulated tool calls as complete functionCall parts
  if (finishReason) {
    const indices = Object.keys(state._toolCallAccum);
    for (const idx of indices) {
      const accum = state._toolCallAccum[idx];
      let args = {};
      try { args = JSON.parse(accum.arguments); } catch { /* empty */ }
      // Restore original tool name if it was prefixed during cloaking
      const originalName = state.toolNameMap?.get(accum.name) || accum.name;
      parts.push({
        functionCall: {
          name: originalName,
          args
        }
      });
    }
  }

  // Skip empty non-finish chunks
  if (parts.length === 0 && !finishReason) return null;

  // Ensure at least empty text part on finish with no content
  if (parts.length === 0 && finishReason) {
    parts.push({ text: "" });
  }

  // Build candidate
  const candidate = { content: { role: GEMINI_ROLE.MODEL, parts } };

  // Finish reason mapping
  if (finishReason) {
    const reasonMap = {
      [OPENAI_FINISH.STOP]: GEMINI_FINISH.STOP,
      [OPENAI_FINISH.LENGTH]: GEMINI_FINISH.MAX_TOKENS,
      [OPENAI_FINISH.TOOL_CALLS]: GEMINI_FINISH.STOP,
      [OPENAI_FINISH.CONTENT_FILTER]: GEMINI_FINISH.SAFETY
    };
    candidate.finishReason = reasonMap[finishReason] || GEMINI_FINISH.STOP;
  }

  // Build response
  const response = {
    candidates: [candidate],
    modelVersion: state._modelVersion,
    responseId: state._responseId
  };

  // Usage metadata
  const usage = chunk.usage || state._usage;
  if (usage) {
    response.usageMetadata = {
      promptTokenCount: usage.prompt_tokens || 0,
      candidatesTokenCount: usage.completion_tokens || 0,
      totalTokenCount: usage.total_tokens || 0
    };
    if (usage.completion_tokens_details?.reasoning_tokens) {
      response.usageMetadata.thoughtsTokenCount = usage.completion_tokens_details.reasoning_tokens;
    }
    if (usage.prompt_tokens_details?.cached_tokens) {
      response.usageMetadata.cachedContentTokenCount = usage.prompt_tokens_details.cached_tokens;
    }
  }

  return { response };
}

// Non-streaming Chat Completions must also return Cloud Code's response envelope.
// A JSON chat.completion is not directly understood by the Antigravity IDE.
export function openaiChatCompletionToAntigravityResponse(completion) {
  const choice = completion?.choices?.[0];
  if (!choice) return completion;
  const message = choice.message || {};
  const parts = [];
  const reasoning = message.reasoning_content || message.reasoning;
  if (typeof reasoning === "string" && reasoning) parts.push({ text: reasoning, thought: true });
  const contentText = typeof message.content === "string"
    ? message.content
    : Array.isArray(message.content)
      ? message.content.filter(p => p?.type === "text").map(p => p.text || "").join("")
      : "";
  if (contentText) parts.push({ text: contentText });
  for (const tc of message.tool_calls || []) {
    const fn = tc.function || {};
    let args = {};
    try { args = typeof fn.arguments === "string" ? JSON.parse(fn.arguments) : fn.arguments || {}; }
    catch { args = {}; }
    parts.push({ functionCall: { name: fn.name || tc.name || "", args } });
  }
  if (!parts.length) parts.push({ text: "" });
  const reason = { stop: "STOP", length: "MAX_TOKENS", tool_calls: "STOP", content_filter: "SAFETY" }[choice.finish_reason] || "STOP";
  const response = {
    candidates: [{ content: { role: GEMINI_ROLE.MODEL, parts }, finishReason: reason }],
    modelVersion: completion.model || "",
    responseId: completion.id || "",
  };
  if (completion.usage) {
    const usage = completion.usage;
    response.usageMetadata = {
      promptTokenCount: usage.prompt_tokens || 0,
      candidatesTokenCount: usage.completion_tokens || 0,
      totalTokenCount: usage.total_tokens || 0,
    };
    const thoughts = usage.completion_tokens_details?.reasoning_tokens;
    if (thoughts) response.usageMetadata.thoughtsTokenCount = thoughts;
  }
  return { response };
}

// OpenAI Responses targets (Codex and related providers) return output items,
// not Chat Completions choices. Adapt them back to native Antigravity JSON.
export function openaiResponsesToAntigravityResponse(response) {
  if (!Array.isArray(response?.output)) return response;
  const textParts = [];
  const thoughts = [];
  const toolCalls = [];
  for (const item of response.output) {
    if (item.type === "message") {
      for (const part of item.content || []) {
        if (typeof part?.text === "string") textParts.push(part.text);
      }
    } else if (item.type === "reasoning") {
      for (const part of item.summary || []) {
        if (typeof part?.text === "string") thoughts.push(part.text);
      }
    } else if (item.type === "function_call" || item.type === "custom_tool_call") {
      toolCalls.push({ function: { name: item.name || "", arguments: item.arguments || item.input || "{}" } });
    }
  }
  const completion = {
    id: response.id || "",
    model: response.model || "",
    choices: [{
      finish_reason: toolCalls.length ? "tool_calls" : "stop",
      message: {
        role: "assistant",
        content: textParts.join(""),
        ...(thoughts.length ? { reasoning_content: thoughts.join("\n") } : {}),
        ...(toolCalls.length ? { tool_calls: toolCalls } : {}),
      },
    }],
    usage: {
      prompt_tokens: response.usage?.input_tokens || 0,
      completion_tokens: response.usage?.output_tokens || 0,
      total_tokens: response.usage?.total_tokens || 0,
    },
  };
  return openaiChatCompletionToAntigravityResponse(completion);
}

// Register
register(FORMATS.OPENAI, FORMATS.ANTIGRAVITY, null, openaiToAntigravityResponse);
