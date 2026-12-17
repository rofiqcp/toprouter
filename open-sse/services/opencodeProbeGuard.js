// Classify real upstream model test results; never impose a provider-wide cooldown.
export function classifyOpenCodeProbeResult(result) {
  if (result?.ok) return "CALLABLE";
  if (result?.status === 429) return "RATE_LIMITED";
  if (result?.status === 410) return "DEPRECATED";
  if (result?.status === 400 && /model is unavailable/i.test(String(result?.error || ""))) return "UNAVAILABLE";
  if (result?.status === 400) return "INVALID_PAYLOAD";
  if (result?.status === 401 || result?.status === 403) return "ACCESS_DENIED";
  return "INFERENCE_ERROR";
}
