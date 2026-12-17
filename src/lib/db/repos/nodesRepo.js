import { firstRow, resultRows, withTransaction } from "../queryResults.js";
import { v4 as uuidv4 } from "uuid";
import { getDatabase } from "../driver.js";
import { parseJson, stringifyJson } from "../helpers/jsonCol.js";

function rowToNode(row) {
  if (!row) return null;
  const extra = parseJson(row.data, {});
  return { ...extra, id: row.id, type: row.type, name: row.name, createdAt: row.createdAt, updatedAt: row.updatedAt };
}

function nodeToRow(n) {
  const { id, type, name, createdAt, updatedAt, ...rest } = n;
  return { id, type: type ?? null, name: name ?? null, data: stringifyJson(rest), createdAt, updatedAt };
}

async function upsert(db, n) {
  const r = nodeToRow(n);
  await db.query(
    "INSERT INTO providernodes(id, type, name, data, createdAt, updatedAt)\n     VALUES($1, $2, $3, $4, $5, $6)\n     ON CONFLICT(id) DO UPDATE SET\n       type=excluded.type, name=excluded.name, data=excluded.data, updatedAt=excluded.updatedAt",
    [r.id, r.type, r.name, r.data, r.createdAt, r.updatedAt]
  );
}

export async function getProviderNodes(filter = {}) {
  const db = await getDatabase();
  const where = [];
  const params = [];
  if (filter.type) { where.push("type = $" + (params.length + 1)); params.push(filter.type); }
  const sql = `SELECT * FROM providerNodes${where.length ? ` WHERE ${where.join(" AND ")}` : ""}`;
  const rows = await db.query(sql, params).then(resultRows);
  return rows.map(rowToNode);
}

export async function getProviderNodeById(id) {
  const db = await getDatabase();
  const row = await db.query("SELECT * FROM providernodes WHERE id = $1", [id]).then(firstRow);
  return rowToNode(row);
}

export async function createProviderNode(data) {
  const db = await getDatabase();
  const now = new Date().toISOString();
  const node = { id: data.id || uuidv4(), type: data.type, name: data.name, prefix: data.prefix, apiType: data.apiType, baseUrl: data.baseUrl, createdAt: now, updatedAt: now };
  await upsert(db, node);
  return node;
}

export async function updateProviderNode(id, data) {
  const db = await getDatabase();
  let result = null;
  await withTransaction(db, async (db) => {
    const row = await db.query("SELECT * FROM providernodes WHERE id = $1", [id]).then(firstRow);
    if (!row) return;
    const merged = { ...rowToNode(row), ...data, updatedAt: new Date().toISOString() };
    await upsert(db, merged);
    result = merged;
  });
  return result;
}

export async function deleteProviderNode(id) {
  const db = await getDatabase();
  let removed = null;
  await withTransaction(db, async (db) => {
    const row = await db.query("SELECT * FROM providernodes WHERE id = $1", [id]).then(firstRow);
    if (!row) return;
    removed = rowToNode(row);
    await db.query("DELETE FROM providernodes WHERE id = $1", [id]);
  });
  return removed;
}
