// Live model catalogs that some provider pages list instead of the static registry.
// Shared by the model picker, basic chat and the CLI-tool cards so they all read the
// same sources as the provider page (see LIVE_CATALOG_PROVIDERS).
import { LIVE_CATALOG_PROVIDERS, SUPPLEMENT_PROVIDERS } from "@/shared/utils/selectableModels";

export const liveCatalogUrl = (provider, connectionId) => SUPPLEMENT_PROVIDERS.includes(provider)
  ? "/api/providers/kilo/free-models"
  : `/api/providers/${encodeURIComponent(connectionId)}/models`;

/**
 * [provider, url] pairs to fetch for the given connections. OpenCode Free has no
 * connection row, so it is always requested.
 */
export function getLiveCatalogRequests(connections) {
  const requests = [["opencode", liveCatalogUrl("opencode", "opencode")]];
  for (const connection of Array.isArray(connections) ? connections : []) {
    const { id, provider } = connection || {};
    if (!id || provider === "opencode") continue;
    if (LIVE_CATALOG_PROVIDERS.includes(provider) || SUPPLEMENT_PROVIDERS.includes(provider)) {
      requests.push([provider, liveCatalogUrl(provider, id)]);
    }
  }
  const seen = new Set();
  return requests
    .filter((request) => !seen.has(request.join()) && seen.add(request.join()))
    .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
}

/** Merge catalog rows per provider, de-duplicated by model id. */
export function mergeCatalogRows(rows) {
  const catalogs = {};
  for (const [provider, list] of rows) {
    const merged = catalogs[provider] ||= [];
    const seen = new Set(merged.map((model) => model.id));
    for (const model of list) {
      if (!model?.id || seen.has(model.id)) continue;
      seen.add(model.id);
      merged.push({ ...model, name: model.name || model.display_name || model.id });
    }
  }
  return catalogs;
}

/**
 * Fetch every live catalog. `read(url)` returns the parsed JSON (or null); a failing
 * catalog only drops that provider's live list, never the others.
 */
export async function fetchLiveCatalogs(connections, read) {
  const rows = await Promise.all(getLiveCatalogRequests(connections).map(async ([provider, url]) => {
    try {
      const data = await read(url);
      return [provider, Array.isArray(data?.models) ? data.models : []];
    } catch {
      return [provider, []];
    }
  }));
  return mergeCatalogRows(rows);
}
