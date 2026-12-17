import { firstRow, resultRows, withTransaction } from "../queryResults.js";
import { lockKv } from "../helpers/kvStore.js";
import { getDatabase } from "../driver.js";
import { parseJson, stringifyJson } from "../helpers/jsonCol.js";

const SCOPE = "disabledModels";

export async function getDisabledModels() {
  const db = await getDatabase();
  const rows = await db.query("SELECT key, value FROM kv WHERE scope = $1", [SCOPE]).then(resultRows);
  const out = {};
  for (const r of rows) out[r.key] = parseJson(r.value, []);
  return out;
}

export async function getDisabledByProvider(providerAlias) {
  const db = await getDatabase();
  const row = await db.query("SELECT value FROM kv WHERE scope = $1 AND key = $2", [SCOPE, providerAlias]).then(firstRow);
  return row ? (parseJson(row.value, []) || []) : [];
}

// Atomic read-merge-write inside a transaction (no JS yield mid-transaction).
export async function disableModels(providerAlias, ids) {
  if (!providerAlias || !Array.isArray(ids)) return;
  const db = await getDatabase();
  await withTransaction(db, async (tx) => {
    await lockKv(tx, SCOPE, providerAlias);
    const row = await tx.query("SELECT value FROM kv WHERE scope = $1 AND key = $2", [SCOPE, providerAlias]).then(firstRow);
    const current = row ? (parseJson(row.value, []) || []) : [];
    const merged = [...new Set([...current, ...ids])];
    await tx.query(
      "INSERT INTO kv(scope, key, value) VALUES($1, $2, $3) ON CONFLICT(scope, key) DO UPDATE SET value = excluded.value",
      [SCOPE, providerAlias, stringifyJson(merged)]
    );
  });
}

export async function enableModels(providerAlias, ids) {
  if (!providerAlias) return;
  const db = await getDatabase();
  await withTransaction(db, async (tx) => {
    await lockKv(tx, SCOPE, providerAlias);
    if (!Array.isArray(ids) || ids.length === 0) {
      await tx.query("DELETE FROM kv WHERE scope = $1 AND key = $2", [SCOPE, providerAlias]);
      return;
    }
    const row = await tx.query("SELECT value FROM kv WHERE scope = $1 AND key = $2", [SCOPE, providerAlias]).then(firstRow);
    const current = row ? (parseJson(row.value, []) || []) : [];
    const removeSet = new Set(ids);
    const next = current.filter((id) => !removeSet.has(id));
    if (next.length === 0) {
      await tx.query("DELETE FROM kv WHERE scope = $1 AND key = $2", [SCOPE, providerAlias]);
    } else {
      await tx.query(
        "INSERT INTO kv(scope, key, value) VALUES($1, $2, $3) ON CONFLICT(scope, key) DO UPDATE SET value = excluded.value",
        [SCOPE, providerAlias, stringifyJson(next)]
      );
    }
  });
}