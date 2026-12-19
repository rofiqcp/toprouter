import { getAzureDeploymentPool } from "open-sse/providers/azureDeployment.js";
import { proxyAwareFetch } from "open-sse/utils/proxyFetch.js";
import { resolveMiniMaxModels } from "open-sse/services/minimaxModels.js";
import { PROVIDER_MODELS, PROVIDER_ID_TO_ALIAS, getModelKind } from "@/shared/constants/models";
import {
  ALIAS_TO_ID,
  AI_PROVIDERS,
  FREE_PROVIDERS,
  getProviderAlias,
  isAnthropicCompatibleProvider,
  isOpenAICompatibleProvider,
} from "@/shared/constants/providers";
import { getProviderConnections, getCombos, getCustomModels, getModelAliases } from "@/lib/localDb";
import { getDisabledModels } from "@/lib/disabledModelsDb";
import { getKeyAccessContext, filterModelsListForKey } from "@/sse/services/keyAccess.js";
import { resolveKiroModels } from "open-sse/services/kiroModels.js";
import { resolveKimchiModels } from "open-sse/services/kimchiModels.js";
import { resolveQoderModels, routableQoderModels } from "open-sse/services/qoderModels.js";
import { resolveCopilotModels } from "open-sse/services/copilotModels.js";
import { resolveClinepassModels, resolveClineModels } from "open-sse/services/clinepassModels.js";
import { resolveGrokCliModels } from "open-sse/services/grokCliModels.js";
import { resolveCursorModels } from "open-sse/services/cursorModels.js";
import { resolveZedModels } from "open-sse/shared/zedAuth.js";
import { resolveCommandCodeModels } from "open-sse/services/commandcodeModels.js";
import { updateProviderCredentials } from "@/sse/services/tokenRefresh";
import { resolveConnectionProxyConfig } from "@/lib/network/connectionProxy";
import { capabilitiesFromServiceKind, getCapabilitiesForModel, aggregateComboCapabilities } from "open-sse/providers/capabilities.js";
import { applyModelTokenLimits, comboTokenLimits, publishTokenLimits, reportedTokenLimits } from "open-sse/providers/tokenLimits.js";
import { getThinkingLevels } from "open-sse/providers/thinkingLevels.js";
import { getOpenCodeFreeCatalog } from "open-sse/services/opencodeFreeCatalog.js";

// Qoder shares one live resolver across intl (qoder) and CN (qoder-cn); the
// credentials carry the provider id so qoderModels picks the right region's
// catalog endpoint.
async function resolveQoderLiveModels(conn, provider) {
  const result = await resolveQoderModels({
    provider,
    accessToken: conn.accessToken,
    // PAT (pt-...) connections keep the token in apiKey; without it the live
    // catalog silently fails and /v1/models falls back to the static list.
    apiKey: conn.apiKey,
    refreshToken: conn.refreshToken,
    email: conn.email,
    displayName: conn.displayName,
    providerSpecificData: conn.providerSpecificData || {}
  });
  // Visible + hidden (enable:false) catalog keys — chat routes all of them.
  const models = routableQoderModels(result);
  if (!models.length) return null;
  return { models: models.map((m) => ({ id: m.id, name: m.name })) };
}

// Combo seats use UI aliases; the model registry also has transport aliases.
// Capability overrides and catalog limits are keyed by provider id.
const ALIAS_TO_PROVIDER_ID = {
  ...Object.fromEntries(
    Object.entries(PROVIDER_ID_TO_ALIAS).map(([id, alias]) => [alias, id])
  ),
  ...ALIAS_TO_ID,
};

// Per-provider live model resolvers. Each receives a connection record and
// returns { models: [{ id, name? }, ...] } | null on failure.
// Adding a provider here makes /v1/models prefer the live catalog for it.
const LIVE_MODEL_RESOLVERS = {
  minimax: async (conn) => {
    const proxy = await resolveConnectionProxyConfig(conn.providerSpecificData || {});
    return resolveMiniMaxModels(conn, (url, options) => proxyAwareFetch(url, options, proxy));
  },
  kiro: async (conn) => {
    const result = await resolveKiroModels({
      accessToken: conn.accessToken,
      refreshToken: conn.refreshToken,
      providerSpecificData: conn.providerSpecificData || {}
    }, { log: console });
    return result?.models?.length ? { models: result.models } : null;
  },
  qoder: async (conn) => resolveQoderLiveModels(conn, "qoder"),
  "qoder-cn": async (conn) => resolveQoderLiveModels(conn, "qoder-cn"),
  kimchi: async (conn) => {
    const result = await resolveKimchiModels({
      accessToken: conn.accessToken,
      apiKey: conn.apiKey,
      providerSpecificData: conn.providerSpecificData || {}
    }, { log: console });
    return result?.models?.length ? { models: result.models } : null;
  },
  github: async (conn) => {
    const result = await resolveCopilotModels({
      accessToken: conn.accessToken,
      refreshToken: conn.refreshToken,
      providerSpecificData: conn.providerSpecificData || {}
    }, {
      log: console,
      onCredentialsRefreshed: async (refreshed) => {
        await updateProviderCredentials(conn.id, {
          copilotToken: refreshed.copilotToken,
          copilotTokenExpiresAt: refreshed.copilotTokenExpiresAt,
          existingProviderSpecificData: conn.providerSpecificData || {},
        });
      },
    });
    return result?.models?.length ? { models: result.models } : null;
  },
  clinepass: async (conn) => {
    const result = await resolveClinepassModels({
      accessToken: conn.accessToken,
      apiKey: conn.apiKey,
    });
    return result?.models?.length ? { models: result.models } : null;
  },
  cline: async (conn) => {
    const result = await resolveClineModels({
      accessToken: conn.accessToken,
      apiKey: conn.apiKey,
    });
    return result?.models?.length ? { models: result.models } : null;
  },
  "grok-cli": async (conn) => {
    const proxy = await resolveConnectionProxyConfig(conn.providerSpecificData || {});
    const result = await resolveGrokCliModels({
      ...conn,
      connectionId: conn.id,
    }, {
      log: console,
      proxyOptions: {
        connectionProxyEnabled: proxy.connectionProxyEnabled === true,
        connectionProxyUrl: proxy.connectionProxyUrl || "",
        connectionNoProxy: proxy.connectionNoProxy || "",
        vercelRelayUrl: proxy.vercelRelayUrl || "",
        strictProxy: proxy.strictProxy === true,
      },
      onCredentialsRefreshed: async (refreshed) => {
        await updateProviderCredentials(conn.id, {
          ...refreshed,
          existingProviderSpecificData: conn.providerSpecificData || {},
        });
      },
    });
    return result?.models?.length ? { models: result.models } : null;
  },
  cursor: async (conn) => {
    const result = await resolveCursorModels({
      accessToken: conn.accessToken,
      providerSpecificData: conn.providerSpecificData || {},
    }, { log: console });
    return result?.models?.length ? { models: result.models } : null;
  },
  zed: async (conn) => {
    const result = await resolveZedModels({
      accessToken: conn.accessToken,
      providerSpecificData: conn.providerSpecificData || {},
    });
    if (!result?.models?.length) return null;
    return {
      models: result.models
        .filter((m) => !m.isDisabled)
        .map((m) => ({
          id: m.id,
          name: m.name,
          capabilities: m.supportsTools ? { tools: true } : undefined,
        })),
    };
  },
  // CommandCode's catalog is public and account-independent, so no per-connection
  // credentials are needed — the connection only has to exist and be active.
  commandcode: async () => {
    const result = await resolveCommandCodeModels();
    if (!result?.models?.length) return null;
    return { models: result.models.map(({ id, name }) => ({ id, name })) };
  },
};

const parseOpenAIStyleModels = (data) => {
  if (Array.isArray(data)) return data;
  return data?.data || data?.models || data?.results || [];
};

// Header sent by fetchCompatibleModelIds to detect cross-instance /models fetches
// and break recursive loops between 9router instances connected to each other.
const INTERNAL_MODELS_FETCH_HEADER = "x-9r-internal-models-fetch";

// LLM kind sentinel — combos/models with no explicit kind default to LLM
const LLM_KIND = "llm";

// Map per-model `type` field (in PROVIDER_MODELS) to service kind.
// Models without `type` are treated as LLM.
const MODEL_TYPE_TO_KIND = {
  image: "image",
  tts: "tts",
  embedding: "embedding",
  stt: "stt",
  imageToText: "imageToText",
  systemone: "systemone",
  video: "video",
};

function modelKind(model) {
  const k = model?.kind || model?.type;
  if (!k) return LLM_KIND;
  return MODEL_TYPE_TO_KIND[k] || LLM_KIND;
}

// For dynamic/unknown model IDs (compatible providers, alias map, custom models)
// fall back to provider-level kind matching when per-model type is unavailable.
function inferKindFromUnknownModelId(modelId) {
  const lower = String(modelId).toLowerCase();
  if (/embed/.test(lower)) return "embedding";
  if (/tts|speech|audio|voice/.test(lower)) return "tts";
  if (/image|imagen|dall-?e|flux|sdxl|sd-|stable-diffusion/.test(lower)) return "image";
  return LLM_KIND;
}

const DYNAMIC_MODELS_CACHE_TTL_MS = 60_000;
const DYNAMIC_MODELS_TIMEOUT_MS = 4_000;
const dynamicModelsCache = new Map();
const dynamicModelsInFlight = new Map();

function withTimeout(promise, ms) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`timeout after ${ms}ms`)), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

async function cachedDynamicFetch(cacheKey, loader) {
  const bypassCache = Boolean(process.env.VITEST || process.env.NODE_ENV === "test");
  if (!bypassCache) {
    const hit = dynamicModelsCache.get(cacheKey);
    if (hit && Date.now() < hit.expiresAt) return hit.value;
  }
  if (bypassCache) return withTimeout(loader(), DYNAMIC_MODELS_TIMEOUT_MS);
  const pending = dynamicModelsInFlight.get(cacheKey);
  if (pending) return pending;

  const task = withTimeout(Promise.resolve().then(loader), DYNAMIC_MODELS_TIMEOUT_MS)
    .then((value) => {
      if (dynamicModelsCache.size >= 200) {
        dynamicModelsCache.delete(dynamicModelsCache.keys().next().value);
      }
      dynamicModelsCache.set(cacheKey, { value, expiresAt: Date.now() + DYNAMIC_MODELS_CACHE_TTL_MS });
      return value;
    })
    .finally(() => dynamicModelsInFlight.delete(cacheKey));
  dynamicModelsInFlight.set(cacheKey, task);
  return task;
}

async function fetchCompatibleModelIds(connection) {
  if (!connection?.apiKey) return [];

  const baseUrl = typeof connection?.providerSpecificData?.baseUrl === "string"
    ? connection.providerSpecificData.baseUrl.trim().replace(/\/$/, "")
    : "";

  if (!baseUrl) return [];

  let url = `${baseUrl}/models`;
  const headers = {
    "Content-Type": "application/json",
  };

  if (isOpenAICompatibleProvider(connection.provider)) {
    headers.Authorization = `Bearer ${connection.apiKey}`;
  } else if (isAnthropicCompatibleProvider(connection.provider)) {
    if (url.endsWith("/messages/models")) {
      url = url.slice(0, -9);
    } else if (url.endsWith("/messages")) {
      url = `${url.slice(0, -9)}/models`;
    }
    headers["x-api-key"] = connection.apiKey;
    headers["anthropic-version"] = "2023-06-01";
    headers.Authorization = `Bearer ${connection.apiKey}`;
  } else {
    return [];
  }

  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), DYNAMIC_MODELS_TIMEOUT_MS);
    const response = await fetch(url, {
      method: "GET",
      headers: { ...headers, [INTERNAL_MODELS_FETCH_HEADER]: "1" },
      cache: "no-store",
      signal: controller.signal,
    });
    clearTimeout(timeoutId);

    if (!response.ok) return [];

    const data = await response.json();
    const rawModels = parseOpenAIStyleModels(data);

    return [...new Map(rawModels.map(model => {
      const id = model?.id || model?.name || model?.model;
      return [id, { id, capabilities: reportedTokenLimits(model) }];
    }).filter(([id]) => typeof id === "string" && id.trim())).values()];
  } catch {
    return [];
  }
}

// Provider matches kindFilter when its serviceKinds intersect the requested kinds.
// LLM is the default kind for providers missing serviceKinds.
function providerMatchesKinds(providerId, kindFilter) {
  const provider = AI_PROVIDERS[providerId];
  const kinds = Array.isArray(provider?.serviceKinds) && provider.serviceKinds.length > 0
    ? provider.serviceKinds
    : [LLM_KIND];
  return kindFilter.some((k) => kinds.includes(k));
}

// Combo matches kindFilter when its `kind` field is in the list.
// Combos with no kind are treated as LLM.
function comboMatchesKinds(combo, kindFilter) {
  const kind = combo?.kind || LLM_KIND;
  return kindFilter.includes(kind);
}

// Nested combo names are valid seats — the model selector exposes them and
// chat routing resolves them recursively — but a no-slash seat is otherwise
// treated as a literal model and publishes the 200k floor. Expand nested
// names (cycle-guarded) so the published window is the true min across the
// whole chain.
/**
 * Build OpenAI-format models list filtered by service kinds.
 * @param {string[]} kindFilter - List of service kinds to include (e.g. ["llm"], ["webSearch","webFetch"]).
 */
export async function buildModelsList(kindFilter, options = {}) {
  // When this header is present, the /v1/models request came from another
  // 9router instance's fetchCompatibleModelIds — skip dynamic fetch to break
  // cross-instance recursive loops.
  const skipDynamicFetch = options.skipDynamicFetch === true;
  let connections = [];
  try {
    connections = await getProviderConnections();
    connections = connections.filter(c => c.isActive !== false);
  } catch (e) {
    console.log("Could not fetch providers, returning all models");
  }

  let combos = [];
  try {
    combos = await getCombos();
  } catch (e) {
    console.log("Could not fetch combos");
  }

  let customModels = [];
  try {
    customModels = await getCustomModels();
  } catch (e) {
    console.log("Could not fetch custom models");
  }

  let modelAliases = {};
  try {
    modelAliases = await getModelAliases();
  } catch (e) {
    console.log("Could not fetch model aliases");
  }

  let disabledByAlias = {};
  try {
    disabledByAlias = await getDisabledModels();
  } catch (e) {
    console.log("Could not fetch disabled models");
  }
  const isDisabled = (alias, modelId) => Array.isArray(disabledByAlias[alias]) && disabledByAlias[alias].includes(modelId);

  const activeConnectionByProvider = new Map();
  for (const conn of connections) {
    if (!activeConnectionByProvider.has(conn.provider)) {
      activeConnectionByProvider.set(conn.provider, conn);
    }
  }

  // Include no-auth free providers (e.g. opencode) so their models are exposed in /v1/models
  for (const [id, provider] of Object.entries(FREE_PROVIDERS || {})) {
    if (provider?.noAuth && !activeConnectionByProvider.has(id)) {
      activeConnectionByProvider.set(id, {
        id: "noauth",
        provider: id,
        isActive: true,
      });
    }
  }

  const models = [];
  const providerIds = { ...ALIAS_TO_PROVIDER_ID };
  for (const [providerId, conn] of activeConnectionByProvider) {
    const prefix = conn?.providerSpecificData?.prefix;
    if (prefix && !Object.hasOwn(providerIds, prefix)) providerIds[prefix] = providerId;
  }
  const customByKey = new Map(customModels.filter(m => m?.id && ["llm", "imageToText"].includes(getModelKind(m) || LLM_KIND))
    .map(m => [`${providerIds[m.providerAlias] || m.providerAlias}/${m.id}`, m]));
  const customFor = (provider, model) => customByKey.get(`${providerIds[provider] || provider}/${model}`);
  const combosByName = new Map(
    combos.filter((c) => typeof c?.name === "string").map((c) => [c.name, c]),
  );

  // Lookup map so aggregateComboCapabilities can recursively resolve nested combos
  const comboByName = Object.fromEntries(combos.map((c) => [c.name, c.models]));

  if (connections.length === 0) {
    // DB unavailable -> return static models, filtered by per-model kind
    for (const [alias, providerModels] of Object.entries(PROVIDER_MODELS)) {
      const providerId = ALIAS_TO_PROVIDER_ID[alias] || alias;
      if (providerId === "opencode") continue;
      if (!providerMatchesKinds(providerId, kindFilter)) continue;
      for (const model of providerModels) {
        if (!kindFilter.includes(modelKind(model))) continue;
        if (isDisabled(alias, model.id) || isDisabled(providerId, model.id)) continue;
        models.push({
          id: `${alias}/${model.id}`,
          object: "model",
          owned_by: alias,
          capabilities: applyModelTokenLimits(getCapabilitiesForModel(providerId, model.id), customFor(providerId, model.id)),
        });
      }
    }

    for (const customModel of customModels) {
      if (!customModel?.id || (customModel.type && customModel.type !== "llm")) continue;
      // Custom models without active connection are LLM-only by current schema
      if (!kindFilter.includes(LLM_KIND)) continue;
      const providerAlias = customModel.providerAlias;
      if (!providerAlias || (providerIds[providerAlias] || providerAlias) === "opencode") continue;

      const modelId = String(customModel.id).trim();
      if (!modelId) continue;

      models.push({
        id: `${providerAlias}/${modelId}`,
        object: "model",
        owned_by: providerAlias,
        capabilities: applyModelTokenLimits(getCapabilitiesForModel(providerIds[providerAlias] || providerAlias, modelId), customModel),
      });
    }
  } else {
    // Pre-fetch dynamic compatible & live provider catalogs concurrently so one
    // slow/unreachable upstream never stalls /v1/models sequentially.
    const prefetchedCompat = new Map();
    const prefetchedLive = new Map();
    const prefetchTasks = [];
    for (const [providerId, conn] of activeConnectionByProvider.entries()) {
      if (providerId === "opencode") continue;
      if (!providerMatchesKinds(providerId, kindFilter)) continue;
      const staticAlias = PROVIDER_ID_TO_ALIAS[providerId] || providerId;
      const providerModels = PROVIDER_MODELS[staticAlias] || [];
      let enabledModels = conn?.providerSpecificData?.enabledModels;
      if (providerId === "azure") {
        const pooledModels = connections.filter(c => c.provider === providerId && c.isActive !== false).flatMap(c => getAzureDeploymentPool(c.providerSpecificData));
        enabledModels = [...(Array.isArray(enabledModels) ? enabledModels : []), ...pooledModels];
      }
      const hasExplicitEnabledModels = Array.isArray(enabledModels) && enabledModels.length > 0;
      const isCompatibleProvider =
        isOpenAICompatibleProvider(providerId) || isAnthropicCompatibleProvider(providerId);

      if (isCompatibleProvider && !hasExplicitEnabledModels && providerModels.length === 0 && !skipDynamicFetch) {
        const key = `compat:${providerId}:${conn?.id || conn?.providerSpecificData?.baseUrl || ""}`;
        prefetchTasks.push(
          cachedDynamicFetch(key, () => fetchCompatibleModelIds(conn))
            .then((ids) => { prefetchedCompat.set(providerId, ids); })
            .catch(() => { prefetchedCompat.set(providerId, []); })
        );
      }

      const liveResolver = LIVE_MODEL_RESOLVERS[providerId];
      if (liveResolver && !hasExplicitEnabledModels) {
        const key = `live:${providerId}:${conn?.id || ""}`;
        prefetchTasks.push(
          cachedDynamicFetch(key, () => liveResolver(conn))
            .then((live) => { prefetchedLive.set(providerId, live); })
            .catch((err) => {
              console.log(`Live model fetch failed for ${providerId}: ${err?.message || err}`);
            })
        );
      }
    }
    if (prefetchTasks.length > 0) {
      await Promise.all(prefetchTasks);
    }

    for (const [providerId, conn] of activeConnectionByProvider.entries()) {
      if (providerId === "opencode") continue;
      if (!providerMatchesKinds(providerId, kindFilter)) continue;

      const staticAlias = PROVIDER_ID_TO_ALIAS[providerId] || providerId;
      const outputAlias = (
        conn?.providerSpecificData?.prefix
        || getProviderAlias(providerId)
        || staticAlias
      ).trim();
      const providerModels = PROVIDER_MODELS[staticAlias] || [];
      let enabledModels = conn?.providerSpecificData?.enabledModels;
      if (providerId === "azure") {
        const pooledModels = connections.filter(c => c.provider === providerId && c.isActive !== false).flatMap(c => getAzureDeploymentPool(c.providerSpecificData));
        enabledModels = [...(Array.isArray(enabledModels) ? enabledModels : []), ...pooledModels];
      }
      const hasExplicitEnabledModels =
        Array.isArray(enabledModels) && enabledModels.length > 0;
      const isCompatibleProvider =
        isOpenAICompatibleProvider(providerId) || isAnthropicCompatibleProvider(providerId);
      const catalogProvider = isCompatibleProvider ? outputAlias : providerId;

      // Build kind lookup for static models so we can filter even when only IDs are exposed
      const staticModelKindById = new Map(
        providerModels.map((m) => [m.id, modelKind(m)])
      );
      let liveModelKindById = new Map();
      let liveCapabilitiesById = new Map();

      let rawModelIds = hasExplicitEnabledModels
        ? Array.from(
            new Set(
              enabledModels.filter(
                (modelId) => typeof modelId === "string" && modelId.trim() !== "",
              ),
            ),
          )
        : providerModels.map((model) => model.id);

      if (isCompatibleProvider && rawModelIds.length === 0 && !skipDynamicFetch) {
        const compatibleModels = prefetchedCompat.get(providerId) || [];
        rawModelIds = compatibleModels.map(m => m.id);
        liveCapabilitiesById = new Map(compatibleModels.map(m => [m.id, m.capabilities]));
      }

      // Config-driven live catalog override (e.g. Kiro returns dynamic
      // -thinking/-agentic variants per account). On failure, fall back to
      // whatever rawModelIds already holds.
      const liveResolver = LIVE_MODEL_RESOLVERS[providerId];
      if (liveResolver && !hasExplicitEnabledModels) {
        const live = prefetchedLive.get(providerId);
        if (live?.models?.length) {
          rawModelIds = live.models.map((m) => m.id);
          liveModelKindById = new Map(
            live.models
              .filter((m) => m?.id)
              .map((m) => [m.id, modelKind(m)])
          );
          liveCapabilitiesById = new Map(
            live.models
              .filter((m) => m?.id && m.capabilities)
              .map((m) => [m.id, m.capabilities])
          );
        }
      }

      const modelIds = rawModelIds
        .map((modelId) => {
          if (modelId.startsWith(`${outputAlias}/`)) {
            return modelId.slice(outputAlias.length + 1);
          }
          if (modelId.startsWith(`${staticAlias}/`)) {
            return modelId.slice(staticAlias.length + 1);
          }
          if (modelId.startsWith(`${providerId}/`)) {
            return modelId.slice(providerId.length + 1);
          }
          return modelId;
        })
        .filter((modelId) => typeof modelId === "string" && modelId.trim() !== "");

      const customModelKindById = new Map();
      const customModelIds = customModels
        .filter((m) => {
          if (!m?.id) return false;
          const kind = getModelKind(m) || LLM_KIND;
          // imageToText custom models are vision-capable chat models: expose them
          // both in the default LLM list and in /v1/models/image-to-text.
          if (!kindFilter.includes(kind) && !(kind === "imageToText" && kindFilter.includes(LLM_KIND))) return false;
          const alias = m.providerAlias;
          return alias === staticAlias || alias === outputAlias || alias === providerId;
        })
        .map((m) => {
          const modelId = String(m.id).trim();
          if (modelId) customModelKindById.set(modelId, getModelKind(m) || LLM_KIND);
          return modelId;
        })
        .filter((modelId) => modelId !== "");

      const aliasModelIds = Object.values(modelAliases || {})
        .filter((fullModel) => {
          if (typeof fullModel !== "string" || !fullModel.includes("/")) return false;
          return (
            fullModel.startsWith(`${outputAlias}/`) ||
            fullModel.startsWith(`${staticAlias}/`) ||
            fullModel.startsWith(`${providerId}/`)
          );
        })
        .map((fullModel) => {
          if (fullModel.startsWith(`${outputAlias}/`)) {
            return fullModel.slice(outputAlias.length + 1);
          }
          if (fullModel.startsWith(`${staticAlias}/`)) {
            return fullModel.slice(staticAlias.length + 1);
          }
          if (fullModel.startsWith(`${providerId}/`)) {
            return fullModel.slice(providerId.length + 1);
          }
          return fullModel;
        })
        .filter((modelId) => typeof modelId === "string" && modelId.trim() !== "");

      const mergedModelIds = Array.from(new Set([...modelIds, ...customModelIds, ...aliasModelIds]));

      // Give dashboard authorization and other requests a turn during large catalogs.
      await new Promise(resolve => setImmediate(resolve));
      let batch = 0;
      for (const modelId of mergedModelIds) {
        if (++batch % 128 === 0) await new Promise(resolve => setImmediate(resolve));
        // Resolve kind: prefer custom/live metadata, then static, then ID heuristics.
        const customKind = customModelKindById.get(modelId);
        const liveKind = liveModelKindById.get(modelId);
        const kind = customKind || liveKind || staticModelKindById.get(modelId) || inferKindFromUnknownModelId(modelId);
        // imageToText custom models stay in the LLM list (vision-capable chat models)
        const allowAsLlm = kind === "imageToText" && kindFilter.includes(LLM_KIND);
        if (!kindFilter.includes(kind) && !allowAsLlm) continue;
        if (isDisabled(outputAlias, modelId) || isDisabled(staticAlias, modelId) || isDisabled(providerId, modelId)) continue;

        const model = {
          id: `${outputAlias}/${modelId}`,
          object: "model",
          owned_by: outputAlias,
        };
        // Live-catalog resolvers (kiro/qoder/github/clinepass) mostly only return
        // { id, name } — no per-model capability data. Fall back to the same
        // pattern-matched capabilities the dashboard uses (useModelCaps.js) so
        // dynamically-discovered LLM models still surface vision/reasoning/search/tools.
        const liveCaps = liveCapabilitiesById.get(modelId);
        const serviceCaps = capabilitiesFromServiceKind(customKind || liveKind);
        const baseCaps = kind === LLM_KIND || allowAsLlm
          ? { ...getCapabilitiesForModel(providerId, modelId, catalogProvider), ...serviceCaps, ...liveCaps }
          : (liveCaps || serviceCaps);
        const caps = baseCaps && (kind === LLM_KIND || allowAsLlm)
          ? applyModelTokenLimits(baseCaps, customFor(providerId, modelId), liveCaps)
          : baseCaps;
        if (caps) model.capabilities = caps;
        // Token limits under the snake_case names the OpenAI/OpenRouter
        // convention uses. `capabilities.contextWindow` is camelCase and nested,
        // so clients matching context_length find nothing, fall back to guessing
        // the window from the model name, and guess high — a 372k model read as
        // 1.05M never reaches its compaction threshold and hard-fails upstream.
        // Emitted at top level because not every client recurses into nested
        // objects; the camelCase `capabilities` block stays for compatibility.
        if (kind === LLM_KIND || allowAsLlm) {
          publishTokenLimits(model, caps);
          // Selectable reasoning levels (the set the dashboard picker shows) so clients
          // can build their effort selector from the gateway instead of keeping a
          // per-model table. Omitted when the model has no reasoning.
          const thinkingLevels = getThinkingLevels(providerId, modelId);
          if (Array.isArray(thinkingLevels) && thinkingLevels.length > 0) model.thinking_levels = thinkingLevels;
        }
        models.push(model);
      }

      // Web search/fetch — provider IS the model, expose as {alias}/search and/or {alias}/fetch with explicit kind
      const providerInfo = AI_PROVIDERS[providerId];
      if (kindFilter.includes("webSearch") && providerInfo?.searchConfig) {
        models.push({
          id: `${outputAlias}/search`,
          object: "model",
          kind: "webSearch",
          owned_by: outputAlias,
        });
      }
      if (kindFilter.includes("webFetch") && providerInfo?.fetchConfig) {
        models.push({
          id: `${outputAlias}/fetch`,
          object: "model",
          kind: "webFetch",
          owned_by: outputAlias,
        });
      }
    }
  }

  // Free inference runs only through the official signed-in CLI bridge. The
  // public upstream and static registry can advertise models the bridge cannot use.
  if (kindFilter.includes(LLM_KIND) && activeConnectionByProvider.has("opencode")) {
    const conn = activeConnectionByProvider.get("opencode");
    const staticAlias = PROVIDER_ID_TO_ALIAS.opencode || "oc";
    const alias = (conn?.providerSpecificData?.prefix || getProviderAlias("opencode") || staticAlias).trim();
    const enabled = conn?.providerSpecificData?.enabledModels;
    try {
      const catalog = await withTimeout(getOpenCodeFreeCatalog(), DYNAMIC_MODELS_TIMEOUT_MS);
      if (catalog && !catalog.stale) {
        for (const { id } of catalog.models || []) {
          if (Array.isArray(enabled) && enabled.length && !enabled.includes(id) && !enabled.includes(alias + "/" + id) && !enabled.includes(staticAlias + "/" + id) && !enabled.includes("opencode/" + id)) continue;
          if (isDisabled(alias, id) || isDisabled(staticAlias, id) || isDisabled("opencode", id)) continue;
          const caps = applyModelTokenLimits({
            ...getCapabilitiesForModel("opencode", id),
            tools: false, vision: false, audioInput: false, videoInput: false,
          }, customFor("opencode", id));
          const entry = { id: alias + "/" + id, object: "model", owned_by: alias, capabilities: caps };
          publishTokenLimits(entry, caps);
          models.push(entry);
        }
      }
    } catch {
      // Do not claim that a retired or unverified model is available.
    }
  }

  // Resolve limits from the actual published provider entries (including live data),
  // then fall back to the same catalog/custom settings for unlisted seats.
  const modelCapsByKey = new Map();
  for (const entry of models) {
    if (!entry.id.includes("/") || !entry.capabilities) continue;
    const slash = entry.id.indexOf("/");
    const prefix = entry.id.slice(0, slash), id = entry.id.slice(slash + 1);
    const provider = providerIds[prefix] || prefix;
    const caps = entry.capabilities;
    if (Number.isFinite(caps.contextWindow)) {
      publishTokenLimits(entry, caps);
      modelCapsByKey.set(`${provider}/${id}`, caps);
    }
  }
  const resolveSeat = seat => {
    if (typeof seat !== "string") return null;
    const slash = seat.indexOf("/");
    if (slash <= 0) return getCapabilitiesForModel(null, seat);
    const alias = seat.slice(0, slash);
    const provider = providerIds[alias] || alias;
    const model = seat.slice(slash + 1).replace(/\([^()]+\)\s*$/, "").trim();
    return modelCapsByKey.get(`${provider}/${model}`) ||
      applyModelTokenLimits(getCapabilitiesForModel(provider, model), customFor(provider, model));
  };
  const comboEntries = [];
  for (const combo of combos) {
    if (!comboMatchesKinds(combo, kindFilter)) continue;
    const entry = { id: combo.name, object: "model", owned_by: "combo" };
    if (combo.kind && combo.kind !== LLM_KIND) {
      entry.kind = combo.kind;
      entry.capabilities = capabilitiesFromServiceKind(combo.kind);
    } else {
      const caps = aggregateComboCapabilities(combo.models, comboByName, resolveSeat);
      if (caps) entry.capabilities = caps;
      publishTokenLimits(entry, comboTokenLimits(combo, combosByName, resolveSeat, modelAliases));
    }
    comboEntries.push(entry);
  }
  models.unshift(...comboEntries);

  const dedupedModels = [];
  const seenModelIds = new Set();
  for (const model of models) {
    if (!model?.id || seenModelIds.has(model.id)) continue;
    seenModelIds.add(model.id);
    dedupedModels.push(model);
  }

  return dedupedModels;
}

/**
 * Handle CORS preflight
 */
export async function OPTIONS() {
  return new Response(null, {
    headers: {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, OPTIONS",
      "Access-Control-Allow-Headers": "*",
    },
  });
}

/**
 * GET /v1/models - OpenAI compatible models list (LLM/chat models only by default).
 * For other capabilities use /v1/models/{kind} (image, tts, stt, embedding, image-to-text, web).
 */
export async function GET(request) {
  try {
    // Detect cross-instance recursive /models fetch (another 9router fetching our /models)
    const skipDynamicFetch = request?.headers?.get(INTERNAL_MODELS_FETCH_HEADER) === "1";
    let data = await filterModelsListForKey(
      await getKeyAccessContext(request),
      await buildModelsList([LLM_KIND], { skipDynamicFetch })
    );
    // External clients only see combos: they are the stable, curated entry
    // points. Provider models stay routable by id and visible in the dashboard.
    // Internal cross-instance fetches and TOPROUTER_V1_MODELS_SCOPE=all keep the full list.
    if (!skipDynamicFetch && String(process.env.TOPROUTER_V1_MODELS_SCOPE || "combos").toLowerCase() !== "all") {
      data = data.filter((model) => model?.owned_by === "combo");
    }
    return Response.json({ object: "list", data }, {
      headers: { "Access-Control-Allow-Origin": "*" },
    });
  } catch (error) {
    console.log("Error fetching models:", error);
    return Response.json(
      { error: { message: error.message, type: "server_error" } },
      { status: 500 }
    );
  }
}
