export function inferCatalogModelKind(model) {
  if (!model) return "llm";
  const explicitKind = String(model.kind || "").toLowerCase();
  if (explicitKind) return explicitKind;

  const modality = String(model.modality || model.modalities?.[0] || "").toLowerCase();
  if (modality.includes("embed")) return "embedding";
  if (modality.includes("image")) return "image";
  if (modality.includes("audio") || modality.includes("speech") || modality.includes("transcrib")) return "stt";
  if (modality.includes("chat") || modality.includes("text") || modality.includes("completion")) return "llm";

  const type = String(model.type || "").toLowerCase();
  if (!type || type === "model" || type === "llm" || type === "chat" || type === "text" || type === "completion") {
    return "llm";
  }
  if (type.includes("embed")) return "embedding";
  if (type.includes("image")) return "image";
  if (type.includes("speech") || type.includes("transcrib") || type.includes("audio")) return "stt";
  return type;
}

export function normalizeModelTestResult(data, fallbackLatencyMs = null) {
  const latencyMs = data?.latencyMs != null && Number.isFinite(Number(data.latencyMs))
    ? Number(data.latencyMs)
    : fallbackLatencyMs != null && Number.isFinite(Number(fallbackLatencyMs))
      ? Number(fallbackLatencyMs)
      : null;
  const hasHttpStatus = data?.status != null &&
    Number.isInteger(Number(data.status)) &&
    Number(data.status) >= 100 && Number(data.status) <= 599;
  // Migrate the old diagnostics presentation without deleting historical records:
  // a synthetic 429 from TopRouter is NOT an OpenCode upstream response.
  const localCooldown = data?.classification === "LOCAL_COOLDOWN" ||
    data?.source === "toprouter_guard" ||
    /OpenCode free quota cooldown active/i.test(String(data?.error || ""));
  const ok = data?.ok === true;
  return {
    ok,
    latencyMs,
    status: !localCooldown && hasHttpStatus ? Number(data.status) : null,
    accessed: localCooldown ? false : (data?.accessed ?? hasHttpStatus),
    replied: localCooldown ? false : (data?.replied ?? ok),
    error: localCooldown
      ? "TopRouter paused this test locally after an earlier rate limit; no request was sent for this model."
      : data?.error || null,
    note: localCooldown ? "Not tested upstream" : data?.note || null,
    source: localCooldown ? "toprouter_guard" : (data?.source || null),
    classification: localCooldown ? "LOCAL_COOLDOWN" : data?.classification || (Number(data?.status) === 429 ? "RATE_LIMITED"
      : Number(data?.status) === 410 ? "DEPRECATED"
      : Number(data?.status) === 400 && /model is unavailable/i.test(String(data?.error || "")) ? "UNAVAILABLE"
      : ok ? "CALLABLE" : "INFERENCE_ERROR"),
  };
}

export function sortModelIdsByTestResult(ids, results) {
  const originalIndex = new Map(ids.map((id, index) => [id, index]));
  return [...ids].sort((a, b) => {
    const ra = results?.[a];
    const rb = results?.[b];
    const aTested = !!ra;
    const bTested = !!rb;
    if (aTested !== bTested) return aTested ? -1 : 1;

    if (aTested && bTested) {
      if (ra.ok !== rb.ok) return ra.ok ? -1 : 1;
      const la = Number.isFinite(ra.latencyMs) ? ra.latencyMs : Number.POSITIVE_INFINITY;
      const lb = Number.isFinite(rb.latencyMs) ? rb.latencyMs : Number.POSITIVE_INFINITY;
      if (la !== lb) return la - lb;
    }
    return (originalIndex.get(a) ?? 0) - (originalIndex.get(b) ?? 0);
  });
}

export function formatLatencySeconds(latencyMs) {
  if (!Number.isFinite(Number(latencyMs))) return "—";
  return `${(Number(latencyMs) / 1000).toFixed(Number(latencyMs) >= 1000 ? 2 : 3)}s`;
}


const LEGACY_MODEL_TEST_STORAGE_PREFIX = "toprouter:model-test-state:v1:";

function getLegacyStorageKey(providerAlias) {
  return LEGACY_MODEL_TEST_STORAGE_PREFIX + encodeURIComponent(providerAlias || "unknown");
}

export function normalizePersistedState(state) {
  const order = Array.isArray(state?.order)
    ? state.order.filter((id) => typeof id === "string" && id.length > 0)
    : [];
  const results =
    state?.results && typeof state.results === "object" && !Array.isArray(state.results)
      ? Object.fromEntries(
          Object.entries(state.results).map(([id, result]) => [id, normalizeModelTestResult(result)])
        )
      : {};
  let summary =
    state?.summary && typeof state.summary === "object" && !Array.isArray(state.summary)
      ? state.summary
      : null;

  if (!summary && order.length > 0 && order.every((id) => !!results[id])) {
    const passed = order.filter((id) => results[id]?.ok === true).length;
    summary = {
      type: "test",
      total: order.length,
      completed: order.length,
      passed,
      failed: order.length - passed,
      testedAt: state?.updatedAt || null,
    };
  }

  // Historical TopRouter-generated 429 placeholders must never inflate the
  // number of real upstream attempts, nor be counted as provider failures.
  if (summary?.type === "test" || summary?.type === "test-progress") {
    const deferred = order.filter((id) => results[id]?.classification === "LOCAL_COOLDOWN");
    if (deferred.length > 0) {
      const attempted = order.filter((id) => results[id] && results[id].classification !== "LOCAL_COOLDOWN");
      const passed = attempted.filter((id) => results[id].ok === true).length;
      summary = {
        ...summary, completed: attempted.length, passed,
        failed: attempted.length - passed, stoppedByRateLimit: true,
      };
    }
  }
  return {
    order,
    results,
    summary,
    updatedAt: state?.updatedAt || null,
  };
}

export async function loadModelTestState(providerAlias) {
  if (typeof window === "undefined" || !providerAlias) {
    return { order: [], results: {}, summary: null, updatedAt: null };
  }

  let databaseError = null;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const res = await fetch(
        `/api/models/test-state?providerAlias=${encodeURIComponent(providerAlias)}`,
        { cache: "no-store", credentials: "include" },
      );
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const data = await res.json();
      const dbState = normalizePersistedState(data?.state);
      if (dbState.order.length > 0 || Object.keys(dbState.results).length > 0) {
        return { ...dbState, source: "database", loadError: null };
      }
      databaseError = null;
      break;
    } catch (error) {
      databaseError = error?.message || String(error);
      if (attempt < 2) {
        await new Promise((resolve) => setTimeout(resolve, 250 * (attempt + 1)));
      }
    }
  }

  // One-time migration from the previous browser-only persistence.
  try {
    const legacyKey = getLegacyStorageKey(providerAlias);
    const raw = window.localStorage.getItem(legacyKey);
    if (raw) {
      const legacyState = normalizePersistedState(JSON.parse(raw));
      if (legacyState.order.length > 0 || Object.keys(legacyState.results).length > 0) {
        const migrated = await saveModelTestState(
          providerAlias,
          legacyState.order,
          legacyState.results,
          legacyState.summary,
        );
        if (migrated) window.localStorage.removeItem(legacyKey);
        return { ...legacyState, source: "legacy", loadError: databaseError };
      }
    }
  } catch (error) {
    console.log("Error migrating legacy model test state:", error);
  }

  return {
    order: [],
    results: {},
    summary: null,
    updatedAt: null,
    source: databaseError ? "error" : "database",
    loadError: databaseError,
  };
}

export async function saveModelTestState(providerAlias, order, results, summary = null) {
  if (typeof window === "undefined" || !providerAlias) return false;
  try {
    const res = await fetch("/api/models/test-state", {
      method: "PUT",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        providerAlias,
        order: Array.isArray(order) ? order : [],
        results: results && typeof results === "object" ? results : {},
        summary: summary && typeof summary === "object" ? summary : null,
      }),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json().catch(() => null);
    if (data?.success !== true) throw new Error("Database did not confirm save");
    return true;
  } catch (error) {
    console.log("Error saving model test state to database:", error);
    return false;
  }
}

export async function clearModelTestState(providerAlias) {
  if (typeof window === "undefined" || !providerAlias) return false;
  try {
    const res = await fetch(
      `/api/models/test-state?providerAlias=${encodeURIComponent(providerAlias)}`,
      { method: "DELETE", credentials: "include" },
    );
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json().catch(() => null);
    if (data?.success !== true) throw new Error("Database did not confirm delete");
    return true;
  } catch (error) {
    console.log("Error clearing model test state from database:", error);
    return false;
  }
}
