import { firstRow, resultRows, withTransaction } from "../queryResults.js";
import { v4 as uuidv4 } from "uuid";
import { getDatabase } from "../driver.js";
import { parseJson, stringifyJson } from "../helpers/jsonCol.js";

function rowToPool(row) {
  if (!row) return null;
  const extra = parseJson(row.data, {});
  return {
    ...extra,
    id: row.id,
    isActive: row.isActive === 1 || row.isActive === true,
    testStatus: row.testStatus,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function poolToRow(p) {
  const { id, isActive, testStatus, createdAt, updatedAt, ...rest } = p;
  return {
    id,
    isActive: isActive === false ? 0 : 1,
    testStatus: testStatus ?? null,
    data: stringifyJson(rest),
    createdAt,
    updatedAt,
  };
}

async function upsert(db, p) {
  const r = poolToRow(p);
  await db.query(
    "INSERT INTO proxypools(id, isActive, testStatus, data, createdAt, updatedAt)\n     VALUES($1, $2, $3, $4, $5, $6)\n     ON CONFLICT(id) DO UPDATE SET\n       isActive=excluded.isActive, testStatus=excluded.testStatus,\n       data=excluded.data, updatedAt=excluded.updatedAt",
    [r.id, r.isActive, r.testStatus, r.data, r.createdAt, r.updatedAt]
  );
}

export async function getProxyPools(filter = {}) {
  const db = await getDatabase();
  const where = [];
  const params = [];
  if (filter.isActive !== undefined) { where.push("isActive = $" + (params.length + 1)); params.push(filter.isActive ? 1 : 0); }
  if (filter.testStatus) { where.push("testStatus = $" + (params.length + 1)); params.push(filter.testStatus); }
  const sql = `SELECT * FROM proxyPools${where.length ? ` WHERE ${where.join(" AND ")}` : ""}`;
  const list = (await db.query(sql, params).then(resultRows)).map(rowToPool);
  list.sort((a, b) => new Date(b.updatedAt || 0) - new Date(a.updatedAt || 0));
  return list;
}

export async function getProxyPoolById(id) {
  const db = await getDatabase();
  return rowToPool(await db.query("SELECT * FROM proxypools WHERE id = $1", [id]).then(firstRow));
}

export async function createProxyPool(data) {
  const db = await getDatabase();
  const now = new Date().toISOString();
  const pool = {
    id: data.id || uuidv4(),
    name: data.name,
    proxyUrl: data.proxyUrl,
    noProxy: data.noProxy || "",
    type: data.type || "http",
    isActive: data.isActive !== undefined ? data.isActive : true,
    strictProxy: data.strictProxy === true,
    testStatus: data.testStatus || "unknown",
    lastTestedAt: data.lastTestedAt || null,
    lastError: data.lastError || null,
    createdAt: now,
    updatedAt: now,
  };
  await upsert(db, pool);
  return pool;
}

export async function updateProxyPool(id, data) {
  const db = await getDatabase();
  let result = null;
  await withTransaction(db, async (tx) => {
    const row = await tx.query("SELECT * FROM proxypools WHERE id = $1", [id]).then(firstRow);
    if (!row) return;
    const merged = { ...rowToPool(row), ...data, updatedAt: new Date().toISOString() };
    await upsert(tx, merged);
    result = merged;
  });
  return result;
}

export async function deleteProxyPool(id) {
  const db = await getDatabase();
  let removed = null;
  await withTransaction(db, async (tx) => {
    const row = await tx.query("SELECT * FROM proxypools WHERE id = $1", [id]).then(firstRow);
    if (!row) return;
    removed = rowToPool(row);
    await tx.query("DELETE FROM proxypools WHERE id = $1", [id]);
  });
  return removed;
}