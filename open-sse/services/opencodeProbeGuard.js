// In-process safety guard for manually triggered OpenCode Free diagnostics.
// Rate limiting by OpenCode is a provider decision; never bypass by rotating identities.
const COOLDOWN_MS = 15 * 60 * 1000;
let until = 0;
export function openCodeProbeCooldown(clock = Date.now) {
  const remainingMs = Math.max(0, until - clock());
  return { blocked: remainingMs > 0, remainingMs };
}
export function recordOpenCodeProbeResult(result, clock = Date.now) {
  if (result?.status === 429 || /FreeUsageLimitError/i.test(String(result?.error || ""))) {
    until = Math.max(until, clock() + COOLDOWN_MS);
  }
}
export function resetOpenCodeProbeGuardForTests() { until = 0; }
export function classifyOpenCodeProbeResult(result) {
  if (result?.ok) return "CALLABLE";
  if (result?.status === 429) return "RATE_LIMITED";
  if (result?.status === 410) return "DEPRECATED";
  if (result?.status === 400 && /model is unavailable/i.test(String(result?.error || ""))) return "UNAVAILABLE";
  if (result?.status === 400) return "INVALID_PAYLOAD";
  if (result?.status === 401 || result?.status === 403) return "ACCESS_DENIED";
  return "INFERENCE_ERROR";
}
