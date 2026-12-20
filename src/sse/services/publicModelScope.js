// What external clients may enumerate. Combos are the stable, curated entry points;
// provider models stay routable by id and visible in the dashboard, but the public
// listing endpoints never enumerate them.
//
// Internal cross-instance fetches and TOPROUTER_V1_MODELS_SCOPE=all keep the full list.

export const INTERNAL_MODELS_FETCH_HEADER = "x-9r-internal-models-fetch";
export const COMBO_OWNER = "combo";

export function isInternalModelsFetch(request) {
  return request?.headers?.get(INTERNAL_MODELS_FETCH_HEADER) === "1";
}

export function publicModelsScope(request) {
  if (isInternalModelsFetch(request)) return "all";
  return String(process.env.TOPROUTER_V1_MODELS_SCOPE || "combos").toLowerCase() === "all" ? "all" : "combos";
}

/** Entries of an OpenAI-style models list an external client is allowed to see. */
export function restrictModelsToScope(request, list) {
  if (!Array.isArray(list) || publicModelsScope(request) === "all") return list;
  return list.filter((model) => model?.owned_by === COMBO_OWNER);
}
