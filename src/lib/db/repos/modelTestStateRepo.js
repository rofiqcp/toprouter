import { firstRow, resultRows } from "../queryResults.js";
import { getDatabase } from "../driver.js";
import { parseJson, stringifyJson } from "../helpers/jsonCol.js";

const SCOPE = "modelTestState";
const EMPTY_STATE = Object.freeze({ order: [], results: {}, summary: null });

export async function getModelTestState(providerAlias) {
  if (!providerAlias) return { ...EMPTY_STATE };
  const db = await getDatabase();
  const row = await db.query(
    "SELECT value FROM kv WHERE scope = $1 AND key = $2",
    [SCOPE, providerAlias],
  ).then(firstRow);
  const state = row ? parseJson(row.value, null) : null;
  if (!state || typeof state !== "object" || Array.isArray(state)) {
    return { ...EMPTY_STATE };
  }
  return {
    order: Array.isArray(state.order) ? state.order : [],
    results:
      state.results && typeof state.results === "object" && !Array.isArray(state.results)
        ? state.results
        : {},
    summary:
      state.summary && typeof state.summary === "object" && !Array.isArray(state.summary)
        ? state.summary
        : null,
    updatedAt: state.updatedAt || null,
  };
}

export async function getAllModelTestStates() {
  const db = await getDatabase();
  const rows = await db.query("SELECT key, value FROM kv WHERE scope = $1", [SCOPE]).then(resultRows);
  const out = {};
  for (const row of rows) {
    const value = parseJson(row.value, null);
    if (value && typeof value === "object" && !Array.isArray(value)) {
      out[row.key] = value;
    }
  }
  return out;
}

export async function setModelTestState(providerAlias, state) {
  if (!providerAlias) throw new Error("providerAlias required");
  const db = await getDatabase();
  const next = {
    order: Array.isArray(state?.order) ? state.order : [],
    results:
      state?.results && typeof state.results === "object" && !Array.isArray(state.results)
        ? state.results
        : {},
    summary:
      state?.summary && typeof state.summary === "object" && !Array.isArray(state.summary)
        ? state.summary
        : null,
    updatedAt: new Date().toISOString(),
  };
  await db.query(
    "INSERT INTO kv(scope, key, value) VALUES($1, $2, $3) ON CONFLICT(scope, key) DO UPDATE SET value = excluded.value",
    [SCOPE, providerAlias, stringifyJson(next)],
  );
  return next;
}

export async function deleteModelTestState(providerAlias) {
  if (!providerAlias) return;
  const db = await getDatabase();
  await db.query("DELETE FROM kv WHERE scope = $1 AND key = $2", [SCOPE, providerAlias]);
}
