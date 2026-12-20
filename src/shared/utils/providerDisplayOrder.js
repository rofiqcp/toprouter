// Single source of truth for the order providers appear in on dashboard/providers.
// The model pickers (combos, basic chat, CLI tools) import it so they list providers
// top to bottom exactly as the providers page does.
import {
  OAUTH_PROVIDERS,
  FREE_PROVIDERS,
  FREE_TIER_PROVIDERS,
  APIKEY_PROVIDERS,
  WEB_COOKIE_PROVIDERS,
} from "@/shared/constants/providers";

export const LEGACY_CODEBUDDY = ["codebuddy-cn", "codebuddy-intl"];

export function matchesProviderConnection(providerId, connection) {
  return connection.provider === providerId ||
    (providerId === "codebuddy" && LEGACY_CODEBUDDY.includes(connection.provider));
}

// A provider that reports "unavailable" without an active model lock is usable again.
function effectiveStatus(connection) {
  const coolingDown = Object.entries(connection).some(
    ([key, value]) => key.startsWith("modelLock_") && value && new Date(value).getTime() > Date.now(),
  );
  return connection.testStatus === "unavailable" && !coolingDown ? "active" : connection.testStatus;
}

function createStats(connections) {
  const cache = new Map();
  return (providerId, authType) => {
    const authTypes = Array.isArray(authType) ? authType : [authType];
    const key = JSON.stringify([providerId, authTypes]);
    if (cache.has(key)) return cache.get(key);
    const own = connections.filter(
      (connection) => matchesProviderConnection(providerId, connection) && authTypes.includes(connection.authType),
    );
    const connected = own.filter((connection) => {
      const status = effectiveStatus(connection);
      return status === "active" || status === "success";
    }).length;
    const stats = { connected, total: own.length };
    cache.set(key, stats);
    return stats;
  };
}

// Dual-auth providers (oauth + apikey) store API keys as "apikey" or "api_key".
function dualAuthTypes(info, key) {
  if (key === "kiro" || key === "codebuddy") return ["oauth", "apikey", "api_key"];
  const modes = info?.authModes;
  if (!Array.isArray(modes)) {
    return key in FREE_TIER_PROVIDERS || key in APIKEY_PROVIDERS ? ["oauth", "apikey", "api_key"] : "oauth";
  }
  return modes.includes("apikey") ? ["oauth", "apikey", "api_key"] : "oauth";
}

const byName = (a, b) => (a.name || "").localeCompare(b.name || "");
const hasKind = (info, kind) => (info.serviceKinds ?? ["llm"]).includes(kind);

/**
 * Provider ids in the order dashboard/providers renders them:
 * compatible nodes, OAuth, Free, Free Tier, API Key, Web Cookie.
 *
 * @param {object} input
 * @param {Array} [input.connections] every connection row
 * @param {Array} [input.providerNodes] OpenAI/Anthropic-compatible nodes
 * @returns {string[]}
 */
export function getProviderDisplayOrder({ connections = [], providerNodes = [] } = {}) {
  const statsOf = createStats(Array.isArray(connections) ? connections : []);
  const nodes = Array.isArray(providerNodes) ? providerNodes : [];

  const compatible = [
    ...nodes.filter((node) => node?.type === "openai-compatible"),
    ...nodes.filter((node) => node?.type === "anthropic-compatible"),
  ].map((node) => node.id);

  const oauth = Object.entries(OAUTH_PROVIDERS)
    .filter(([key, info]) => !LEGACY_CODEBUDDY.includes(key) && !info.hidden)
    .sort(([ka, a], [kb, b]) => {
      const priority = (a.priority ?? 999) - (b.priority ?? 999);
      if (priority !== 0) return priority;
      const connected = (statsOf(kb, "oauth").connected > 0 ? 1 : 0) - (statsOf(ka, "oauth").connected > 0 ? 1 : 0);
      return connected || byName(a, b);
    });

  const free = Object.entries(FREE_PROVIDERS)
    .filter(([, info]) => !info.hidden)
    .sort(([, a], [, b]) => (b.noAuth ? 1 : 0) - (a.noAuth ? 1 : 0));

  const freeTier = Object.entries(FREE_TIER_PROVIDERS)
    .filter(([, info]) => !info.hidden && hasKind(info, "llm"))
    .sort(([ka, a], [kb, b]) => {
      const priority = (a.priority ?? 999) - (b.priority ?? 999);
      if (priority !== 0) return priority;
      const noAuth = (b.noAuth ? 1 : 0) - (a.noAuth ? 1 : 0);
      if (noAuth !== 0) return noAuth;
      const connected = (statsOf(ka, dualAuthTypes(a, ka)).connected > 0 ? 0 : 1)
        - (statsOf(kb, dualAuthTypes(b, kb)).connected > 0 ? 0 : 1);
      return connected || byName(a, b);
    });

  const apikey = Object.entries(APIKEY_PROVIDERS)
    .filter(([key, info]) => !info.hidden && !FREE_TIER_PROVIDERS[key] && hasKind(info, "llm"))
    .sort(([ka, a], [kb, b]) => {
      const configured = (statsOf(ka, dualAuthTypes(a, ka)).total > 0 ? 0 : 1)
        - (statsOf(kb, dualAuthTypes(b, kb)).total > 0 ? 0 : 1);
      return configured || byName(a, b);
    });

  const webCookie = Object.entries(WEB_COOKIE_PROVIDERS)
    .filter(([, info]) => !info.hidden && hasKind(info, "llm"))
    .sort(([ka, a], [kb, b]) => {
      const configured = (statsOf(ka, "cookie").total > 0 ? 0 : 1) - (statsOf(kb, "cookie").total > 0 ? 0 : 1);
      return configured || byName(a, b);
    });

  const ordered = [...compatible, ...[oauth, free, freeTier, apikey, webCookie].flatMap((entries) => entries.map(([key]) => key))];
  return [...new Set(ordered)];
}
