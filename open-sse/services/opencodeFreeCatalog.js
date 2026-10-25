// OpenCode Free public catalog: listing does not prove inference access.
// Server-only, fixed upstream URL, stale-on-error, bounded cache and concurrent fetch dedup.
const CATALOG_URL = "https://opencode.ai/zen/v1/models";
const TTL_MS = 15 * 60 * 1000;
const MAX_STALE_MS = 24 * 60 * 60 * 1000;
let snapshot = null;
let pending = null;

export function normalizeOpenCodeFreeCatalog(payload) {
  const data = Array.isArray(payload?.data) ? payload.data : [];
  const seen = new Set();
  return data.flatMap((entry) => {
    const id = typeof entry?.id === "string" ? entry.id.trim() : "";
    if (!/^[a-z0-9][a-z0-9._-]{0,126}-free$/i.test(id) || seen.has(id)) return [];
    seen.add(id);
    // Jev is a System One classifier, NOT a Chat Completions model.
    const kind = /^jev-/i.test(id) ? "systemone" : "llm";
    return [{ id, name: entry.name || id, kind, isFree: true, catalogStatus: "LISTED" }];
  });
}

export async function getOpenCodeFreeCatalog({ fetchImpl = fetch, force = false, clock = Date.now } = {}) {
  const now = clock();
  if (!force && snapshot && now < snapshot.expiresAt) {
    return { ...snapshot.value, stale: false };
  }
  if (pending) return pending;
  pending = (async () => {
    try {
      const response = await fetchImpl(CATALOG_URL, {
        headers: { Accept: "application/json" },
        signal: AbortSignal.timeout(8000),
        cache: "no-store",
      });
      if (!response.ok) throw new Error(`OpenCode catalog HTTP ${response.status}`);
      const models = normalizeOpenCodeFreeCatalog(await response.json());
      if (!models.length) throw new Error("OpenCode catalog did not publish free model IDs");
      const fetchedAt = new Date(clock()).toISOString();
      const value = { models, fetchedAt, source: "opencode-live-catalog" };
      snapshot = { value, fetchedMs: clock(), expiresAt: clock() + TTL_MS };
      return { ...value, stale: false };
    } catch (error) {
      if (snapshot && clock() - snapshot.fetchedMs <= MAX_STALE_MS) {
        // Stale catalog may display, but must never be used for quota-free inference readiness.
        return { ...snapshot.value, stale: true, warning: "Live OpenCode catalog temporarily unavailable; cached listings are unverified." };
      }
      throw error;
    } finally {
      pending = null;
    }
  })();
  return pending;
}

export function resetOpenCodeCatalogForTests() {
  snapshot = null;
  pending = null;
}
