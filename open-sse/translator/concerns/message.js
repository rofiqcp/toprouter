import { OPENAI_BLOCK } from "../schema/index.js";

// Client billing metadata must not become cached system instructions.
export function stripAnthropicBillingHeader(text) {
  if (typeof text !== "string") return "";
  return text.replace(/^x-anthropic-billing-header:[^\n]*(?:\r?\n)?/i, "");
}

// Flatten plain text blocks for OpenAI-compatible providers. Preserve image,
// tool, and cache-aware blocks so their semantic boundaries are not lost.
export function collapseTextParts(parts, opts = {}) {
  const plainText = parts.length > 0 && parts.every(part =>
    part?.type === OPENAI_BLOCK.TEXT && typeof part.text === "string"
    && !(opts.preserveCacheControl && part.cache_control)
    && Object.keys(part).every(key => key === "type" || key === "text" || key === "cache_control"));
  return plainText ? parts.map(part => part.text).join("\n") : parts;
}
