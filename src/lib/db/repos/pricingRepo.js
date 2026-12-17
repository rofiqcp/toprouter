import { firstRow, withTransaction } from "../queryResults.js";
import { getDatabase } from "../driver.js";
import { parseJson, stringifyJson } from "../helpers/jsonCol.js";
import { makeKv, lockKv } from "../helpers/kvStore.js";

const pricingKv = makeKv("pricing");
const CACHE_TTL_MS = 5000;

let cache = { value: null, expiresAt: 0 };

function invalidate() {
  cache = { value: null, expiresAt: 0 };
}

async function getUserPricing() {
  return await pricingKv.getAll();
}

export async function getPricing() {
  const now = Date.now();
  if (cache.value && cache.expiresAt > now) return cache.value;

  const userPricing = await getUserPricing();
  const { PROVIDER_PRICING } = await import("open-sse/providers/pricing.js");
  const merged = {};

  for (const [provider, models] of Object.entries(PROVIDER_PRICING)) {
    merged[provider] = { ...models };
    if (userPricing[provider]) {
      for (const [model, pricing] of Object.entries(userPricing[provider])) {
        merged[provider][model] = merged[provider][model]
          ? { ...merged[provider][model], ...pricing }
          : pricing;
      }
    }
  }

  for (const [provider, models] of Object.entries(userPricing)) {
    if (!merged[provider]) {
      merged[provider] = { ...models };
    } else {
      for (const [model, pricing] of Object.entries(models)) {
        if (!merged[provider][model]) merged[provider][model] = pricing;
      }
    }
  }

  cache = { value: merged, expiresAt: now + CACHE_TTL_MS };
  return merged;
}

export async function getPricingForModel(provider, model) {
  if (!model) return null;
  const userPricing = await getUserPricing();
  if (provider && userPricing[provider]?.[model]) return userPricing[provider][model];
  const { getPricingForModel: resolveConst, PROVIDER_PRICING, isFreeModel } = await import("open-sse/providers/pricing.js");
  const fallback = resolveConst(provider, model);
  // Preserve manually defined gateway prices and explicitly free routes.
  if (PROVIDER_PRICING[provider]?.[model] || isFreeModel(model) ||
      (fallback?.input === 0 && fallback?.output === 0)) return fallback;
  const { getCatalogPricing } = await import("open-sse/providers/catalogOverride.js");
  // Synced list rates are estimates, not subscription billing statements.
  return getCatalogPricing(provider, model) || fallback;
}

// Atomic merge inside transaction (per-provider read-modify-write)
export async function updatePricing(pricingData) {
  const db = await getDatabase();
  await withTransaction(db, async (tx) => {
    await lockKv(tx, "pricing");
    for (const [provider, models] of Object.entries(pricingData)) {
      const row = await tx.query("SELECT value FROM kv WHERE scope = 'pricing' AND key = $1", [provider]).then(firstRow);
      const current = row ? (parseJson(row.value, {}) || {}) : {};
      const merged = { ...current };
      for (const [model, pricing] of Object.entries(models)) {
        merged[model] = pricing;
      }
      await tx.query(
        "INSERT INTO kv(scope, key, value) VALUES('pricing', $1, $2) ON CONFLICT(scope, key) DO UPDATE SET value = excluded.value",
        [provider, stringifyJson(merged)]
      );
    }
  });
  invalidate();
  return await getUserPricing();
}

export async function resetPricing(provider, model) {
  if (!provider) return await getUserPricing();
  const db = await getDatabase();
  await withTransaction(db, async (tx) => {
    await lockKv(tx, "pricing");
    if (!model) {
      await tx.query("DELETE FROM kv WHERE scope = 'pricing' AND key = $1", [provider]);
      return;
    }
    const row = await tx.query("SELECT value FROM kv WHERE scope = 'pricing' AND key = $1", [provider]).then(firstRow);
    const current = row ? (parseJson(row.value, {}) || {}) : {};
    delete current[model];
    if (Object.keys(current).length === 0) {
      await tx.query("DELETE FROM kv WHERE scope = 'pricing' AND key = $1", [provider]);
    } else {
      await tx.query(
        "INSERT INTO kv(scope, key, value) VALUES('pricing', $1, $2) ON CONFLICT(scope, key) DO UPDATE SET value = excluded.value",
        [provider, stringifyJson(current)]
      );
    }
  });
  invalidate();
  return await getUserPricing();
}

export async function resetAllPricing() {
  const db = await getDatabase();
  await withTransaction(db, async tx => {
    await lockKv(tx, "pricing");
    await tx.query("DELETE FROM kv WHERE scope = 'pricing'");
  });
  invalidate();
  return {};
}