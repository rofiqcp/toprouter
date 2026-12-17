import { firstRow, resultRows, withTransaction } from "../queryResults.js";
import { v4 as uuidv4 } from "uuid";
import { getDatabase } from "../driver.js";
import { parseJson, stringifyJson } from "../helpers/jsonCol.js";

function rowToCombo(row) {
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    kind: row.kind,
    models: parseJson(row.models, []),
    tokenLimits: row.context_limit || row.output_limit ? { ...(row.context_limit ? { contextWindow: row.context_limit } : {}), ...(row.output_limit ? { maxOutput: row.output_limit } : {}) } : null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export async function getCombos() {
  const db = await getDatabase();
  const rows = await db.query(`SELECT * FROM combos ORDER BY createdAt ASC`).then(resultRows);
  return rows.map(rowToCombo);
}

export async function getComboById(id) {
  const db = await getDatabase();
  const row = await db.query("SELECT * FROM combos WHERE id = $1", [id]).then(firstRow);
  return rowToCombo(row);
}

export async function getComboByName(name) {
  const db = await getDatabase();
  const row = await db.query("SELECT * FROM combos WHERE name = $1", [name]).then(firstRow);
  return rowToCombo(row);
}

export async function createCombo(data) {
  const db = await getDatabase();
  const now = new Date().toISOString();
  const combo = {
    id: uuidv4(),
    name: data.name,
    kind: data.kind || null,
    models: data.models || [],
    tokenLimits: data.tokenLimits || null,
    createdAt: now,
    updatedAt: now,
  };
  await db.query(
    "INSERT INTO combos(id, name, kind, models, context_limit, output_limit, createdAt, updatedAt) VALUES($1, $2, $3, $4, $5, $6, $7, $8)",
    [combo.id, combo.name, combo.kind, stringifyJson(combo.models), combo.tokenLimits?.contextWindow ?? null, combo.tokenLimits?.maxOutput ?? null, combo.createdAt, combo.updatedAt]
  );
  return combo;
}

export async function updateCombo(id, data) {
  const db = await getDatabase();
  let result = null;
  await withTransaction(db, async (tx) => {
    const row = await tx.query("SELECT * FROM combos WHERE id = $1", [id]).then(firstRow);
    if (!row) return;
    const merged = { ...rowToCombo(row), ...data, updatedAt: new Date().toISOString() };
    await tx.query(
      "UPDATE combos SET name = $1, kind = $2, models = $3, context_limit = $4, output_limit = $5, updatedAt = $6 WHERE id = $7",
      [merged.name, merged.kind, stringifyJson(merged.models || []), merged.tokenLimits?.contextWindow ?? null, merged.tokenLimits?.maxOutput ?? null, merged.updatedAt, id]
    );
    result = merged;
  });
  return result;
}

export async function deleteCombo(id) {
  const db = await getDatabase();
  const res = await db.query("DELETE FROM combos WHERE id = $1", [id]);
  return (res?.rowCount ?? 0) > 0;
}

// Atomic insert-only batch; existing user combos are never overwritten.
export async function createMissingCombos(items) {
  const db = await getDatabase();
  const created = [], skipped = [];
  await withTransaction(db, async tx => {
    for (const item of items) {
      const now = new Date().toISOString();
      const combo = { id: uuidv4(), name: item.name, kind: null, models: item.models, createdAt: now, updatedAt: now };
      const result = await tx.query(
        "INSERT INTO combos(id, name, kind, models, createdAt, updatedAt) VALUES($1, $2, $3, $4, $5, $6) ON CONFLICT(name) DO NOTHING",
        [combo.id, combo.name, combo.kind, stringifyJson(combo.models), now, now]
      );
      if (result.rowCount > 0) created.push(combo);
      else skipped.push(combo.name);
    }
  });
  return { created, skipped };
}
