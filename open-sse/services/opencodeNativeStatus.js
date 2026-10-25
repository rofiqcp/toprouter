// Read live quota information from the authenticated local OpenCode V2 bridge.
// Never construct a network destination from user input.
const DEFAULT_TIMEOUT_MS = 2200;
export function nativeStatusBase(url = process.env.OPENCODE_LOCAL_BRIDGE_URL) {
  if (!url) return null;
  let parsed;
  try { parsed = new URL(url); } catch { throw new Error("Invalid OpenCode native URL"); }
  if (parsed.protocol !== "http:" || parsed.hostname !== "127.0.0.1" ||
      !/^\d{2,5}$/.test(parsed.port) || parsed.pathname !== "/" ||
      parsed.search || parsed.hash || parsed.username || parsed.password) {
    throw new Error("OpenCode bridge must be an uncredentialed HTTP loopback URL");
  }
  return parsed.origin;
}
export async function getOpenCodeNativeStatus(options = {}) {
  const base = nativeStatusBase(options.url);
  if (!base) return { enabled: false, connected: false, freeQuotaLimited: false, retryAfterMs: 0, retryAt: null };
  const request = options.fetchImpl || fetch;
  try {
    const response = await request(base + "/healthz", {
      cache: "no-store", signal: AbortSignal.timeout(options.timeoutMs || DEFAULT_TIMEOUT_MS),
    });
    if (!response.ok) throw new Error("Local OpenCode bridge HTTP " + response.status);
    const data = await response.json();
    if (data?.bridge !== true || data?.version !== "v2") throw new Error("Unexpected OpenCode bridge identity");
    const ms = Number(data.retryAfterMs);
    const retryAfterMs = data.freeQuotaLimited === true && Number.isFinite(ms)
      ? Math.max(0, Math.min(ms, 86400000)) : 0;
    return {
      enabled: true, connected: true, ready: data.officialOpenCodeReady === true,
      freeQuotaLimited: data.freeQuotaLimited === true,
      retryAfterMs,
      retryAt: retryAfterMs > 0 ? new Date(Date.now() + retryAfterMs).toISOString() : null,
    };
  } catch (err) {
    return { enabled: true, connected: false, ready: false, freeQuotaLimited: false,
      retryAfterMs: 0, retryAt: null, error: "Official OpenCode local service is not reachable" };
  }
}
