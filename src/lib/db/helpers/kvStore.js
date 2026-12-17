import { firstRow, resultRows, withTransaction } from "../queryResults.js";
import { getDatabase } from "../driver.js";
import { parseJson, stringifyJson } from "./jsonCol.js";

// Serialize read-modify-write operations even when the target row is absent.
export async function lockKv(tx, scope, key = "") {
  await tx.query("SELECT pg_advisory_xact_lock(hashtext($1)) AS locked", [JSON.stringify(["toprouter:kv", scope, key])]).then(firstRow);
}

export function makeKv(scope) {
  return {
    async get(key, fallback = null) {
      const db = await getDatabase();
      const row = await db.query("SELECT value FROM kv WHERE scope = $1 AND key = $2", [scope, key]).then(firstRow);
      return row ? parseJson(row.value, fallback) : fallback;
    },
    async getAll() {
      const db = await getDatabase();
      const rows = await db.query("SELECT key, value FROM kv WHERE scope = $1", [scope]).then(resultRows);
      const out = {};
      for (const r of rows) { const v = parseJson(r.value); if (v != null) out[r.key] = v; }
      return out;
    },
    async set(key, value) {
      const db = await getDatabase();
      await db.query("INSERT INTO kv(scope, key, value) VALUES($1, $2, $3) ON CONFLICT(scope, key) DO UPDATE SET value = excluded.value", [scope, key, stringifyJson(value)]);
    },
    async setMany(obj) {
      const db = await getDatabase();
      await withTransaction(db, async (tx) => {
        for (const [k, v] of Object.entries(obj)) {
          await tx.query("INSERT INTO kv(scope, key, value) VALUES($1, $2, $3) ON CONFLICT(scope, key) DO UPDATE SET value = excluded.value", [scope, k, stringifyJson(v)]);
        }
      });
    },
    async remove(key) {
      const db = await getDatabase();
      await db.query("DELETE FROM kv WHERE scope = $1 AND key = $2", [scope, key]);
    },
    async clear() {
      const db = await getDatabase();
      await db.query("DELETE FROM kv WHERE scope = $1", [scope]);
    },
  };
}