/** Bounded, recursive redaction for saved diagnostics and export. */
const PRIVATE_KEY = /(^|[_-])(authorization|proxy-authorization|cookie|set-cookie|api[_-]?key|access[_-]?token|refresh[_-]?token|id[_-]?token|client[_-]?secret|password|secret|credentials?|private[_-]?key|session[_-]?token|token|key)([_-]|$)/i;
const SECRETS = /(?:sk-(?:proj-)?[a-z0-9_-]{16,}|gh[pousr]_[a-z0-9]{25,}|AIza[a-z0-9_-]{30,}|Bearer\s+[a-z0-9._~+/=-]{12,})/gi;
export function redactTracePayload(value, depth = 0, seen = new WeakSet()) {
  if (typeof value === "string") {
    const limited = value.length > 64000 ? value.slice(0, 64000) + "[TRUNCATED]" : value;
    return limited.replace(SECRETS, "[REDACTED]").replace(
      /([?&](?:api[_-]?key|access[_-]?token|refresh[_-]?token|token|key|client[_-]?secret|password)=)[^&#\s]+/gi,
      "$1[REDACTED]"
    );
  }
  if (value == null || typeof value !== "object") return value;
  if (depth >= 18) return "[MAX_DEPTH]";
  if (seen.has(value)) return "[CIRCULAR]";
  seen.add(value);
  const out = Array.isArray(value) ? value.slice(0, 200).map(v => redactTracePayload(v, depth + 1, seen)) : Object.fromEntries(
    Object.entries(value).slice(0, 200).map(([k, v]) => [k, PRIVATE_KEY.test(k) ? "[REDACTED]" : redactTracePayload(v, depth + 1, seen)])
  );
  if (Array.isArray(value) && value.length > 200) out.push("[TRUNCATED_ARRAY]");
  if (!Array.isArray(value) && Object.keys(value).length > 200) out.__truncated_keys = true;
  seen.delete(value);
  return out;
}
export function traceSnapshot(value) {
  if (value === undefined) return null;
  try { return redactTracePayload(value); } catch { return "[UNAVAILABLE]"; }
}
export function buildRequestTrace({
  clientRawRequest, normalizedRequest, translatedRequest, upstreamRequest,
  upstreamResponse, finalResponse, sourceFormat, targetFormat,
  provider, model, upstreamStatus, streaming, metadata,
} = {}) {
  const stages = [
    ["client", "1. Raw client request", clientRawRequest],
    ["normalized", "2. Normalized request", normalizedRequest],
    ["translated", "3. Translated provider format", translatedRequest],
    ["upstream", "4. Outbound provider payload", upstreamRequest],
    ["provider_response", "5. Provider response", upstreamResponse],
    ["client_response", "6. Final client response", finalResponse],
  ].map(([key, name, value]) => ({ key, name, captured: value !== undefined && value !== null, data: traceSnapshot(value) }));
  return { version: 1, sourceFormat: sourceFormat || null, targetFormat: targetFormat || null,
    provider: provider || null, model: model || null, streaming: !!streaming,
    upstreamStatus: upstreamStatus ?? null, stages, metadata: traceSnapshot(metadata || {}) };
}
export function traceSummary(trace) {
  if (!trace) return null;
  return { version: trace.version || 1, sourceFormat: trace.sourceFormat || null,
    targetFormat: trace.targetFormat || null, streaming: !!trace.streaming,
    upstreamStatus: trace.upstreamStatus ?? null,
    capturedStages: (trace.stages || []).filter(s => s.captured).map(s => s.key) };
}
