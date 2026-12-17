import { firstRow } from "../queryResults.js";
import { getDatabase } from "../driver.js";

export async function getMeta(key, fallback = null) {
  const db = await getDatabase();
  const row = await db.query("SELECT value FROM _meta WHERE key = $1", [key]).then(firstRow);
  return row ? row.value : fallback;
}

export async function setMeta(key, value) {
  const db = await getDatabase();
  await db.query("INSERT INTO _meta(key, value) VALUES($1, $2) ON CONFLICT(key) DO UPDATE SET value = excluded.value", [key, String(value)]);
}

export async function getMetaSync(database, key, fallback = null) {
  const row = await database.query("SELECT value FROM _meta WHERE key = $1", [key]).then(firstRow);
  return row ? row.value : fallback;
}

export async function setMetaSync(database, key, value) {
  await database.query("INSERT INTO _meta(key, value) VALUES($1, $2) ON CONFLICT(key) DO UPDATE SET value = excluded.value", [key, String(value)]);
}