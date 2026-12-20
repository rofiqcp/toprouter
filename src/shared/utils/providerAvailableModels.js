// The "Available Models" list of a provider, shared by the provider page and the
// model pickers (combos, basic chat, CLI tools) so both always show the same models.
import { getModelKind } from "@/shared/constants/models";
import { applyQoderModelNames, getProviderCustomModelRows } from "@/shared/utils/providerCustomModels";

const isChatModel = (model) => {
  const kind = getModelKind(model);
  return !kind || kind === "llm";
};

/**
 * Built-in chat models plus the chat models the user registered (custom models and
 * legacy aliases), de-duplicated by id. Disabled-model filtering and ordering are
 * left to the caller.
 *
 * @param {object} input
 * @param {string} input.providerAlias   storage alias used by custom models/aliases
 * @param {Array}  input.builtInModels   catalog of the provider (any kind)
 * @param {Array}  [input.customModels]  rows from /api/models/custom
 * @param {object} [input.modelAliases]  aliasName -> "providerAlias/modelId"
 * @param {boolean} [input.includeCustom=true] false for catalogs that are fully live (OpenCode)
 * @returns {Array<{id: string, name: string, source: string, alias?: string, raw: object}>}
 */
export function listAvailableChatModels({
  providerAlias,
  builtInModels = [],
  customModels = [],
  modelAliases = {},
  includeCustom = true,
}) {
  const catalog = applyQoderModelNames(builtInModels, customModels, providerAlias);
  const builtIn = catalog
    .filter((model) => model?.id && isChatModel(model))
    .map((model) => ({ id: model.id, name: model.name || model.display_name || model.id, source: "builtin", raw: model }));
  const custom = includeCustom
    ? getProviderCustomModelRows({ customModels, modelAliases, providerAlias, builtInModels, type: "llm" })
      .map((row) => ({ id: row.id, name: row.name || row.id, source: row.source || "custom", alias: row.alias, raw: row }))
    : [];

  const seen = new Set();
  return [...builtIn, ...custom].filter((model) => {
    if (seen.has(model.id)) return false;
    seen.add(model.id);
    return true;
  });
}

/**
 * Put the models listed in `order` first, in that order; the rest keep their
 * relative position. This is the order a provider page persists after "Test All".
 */
export function applyModelOrder(models, order) {
  if (!Array.isArray(order) || order.length === 0) return models;
  const byId = new Map(models.map((model) => [model.id, model]));
  const listed = new Set();
  const first = [];
  for (const id of order) {
    const model = byId.get(id);
    if (model && !listed.has(id)) {
      listed.add(id);
      first.push(model);
    }
  }
  return [...first, ...models.filter((model) => !listed.has(model.id))];
}
