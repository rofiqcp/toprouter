import { firstRow, withTransaction } from "../queryResults.js";
import { getDatabase } from "../driver.js";
import { parseJson, stringifyJson } from "../helpers/jsonCol.js";
import { makeKv, lockKv } from "../helpers/kvStore.js";

const aliasKv = makeKv("modelAliases");
const customKv = makeKv("customModels");
const mitmKv = makeKv("mitmAlias");

// modelAliases: key=alias, value=modelString
export async function getModelAliases() {
  return await aliasKv.getAll();
}

export async function setModelAlias(alias, model) {
  await aliasKv.set(alias, model);
}

export async function deleteModelAlias(alias) {
  await aliasKv.remove(alias);
}

// customModels: key=`${providerAlias}|${id}|${type}`, value=full model object
function customKey(providerAlias, id, type) {
  return `${providerAlias}|${id}|${type}`;
}

export async function getCustomModels() {
  const all = await customKv.getAll();
  return Object.values(all).filter(Boolean);
}

// Atomic upsert inside transaction to prevent duplicate races.
// Re-adding an existing model updates caps/name without resetting omitted fields.
export async function addCustomModel({ providerAlias, id, type = "llm", name, caps, transport, upstreamModelId, tokenLimits, reportedTokenLimits }) {
  const k = customKey(providerAlias, id, type);
  const cleanTransport = typeof transport === "string" && transport.trim() ? transport.trim() : null;
  const cleanUpstream = typeof upstreamModelId === "string" && upstreamModelId.trim() ? upstreamModelId.trim() : null;
  const db = await getDatabase();
  let added = false;
  await withTransaction(db, async (tx) => {
    await lockKv(tx, "customModels", k);
    const row = await tx.query("SELECT value FROM kv WHERE scope = 'customModels' AND key = $1", [k]).then(firstRow);
    if (row) {
      const prev = parseJson(row.value) || {};
      const next = { ...prev, ...(tokenLimits !== undefined ? { tokenLimits } : {}), ...(reportedTokenLimits && Object.keys(reportedTokenLimits).length ? { reportedTokenLimits: { ...prev.reportedTokenLimits, ...reportedTokenLimits } } : {}), ...(name ? { name } : {}), ...(caps ? { caps } : {}), ...(cleanTransport ? { transport: cleanTransport } : {}), ...(cleanUpstream ? { upstreamModelId: cleanUpstream } : {}) };
      await tx.query("UPDATE kv SET value = $1 WHERE scope = 'customModels' AND key = $2", [stringifyJson(next), k]);
      return;
    }
    const value = stringifyJson({ providerAlias, id, type, name: name || id, ...(tokenLimits !== undefined ? { tokenLimits } : {}), ...(reportedTokenLimits && Object.keys(reportedTokenLimits).length ? { reportedTokenLimits } : {}), ...(caps ? { caps } : {}), ...(cleanTransport ? { transport: cleanTransport } : {}), ...(cleanUpstream ? { upstreamModelId: cleanUpstream } : {}) });
    await tx.query("INSERT INTO kv(scope, key, value) VALUES('customModels', $1, $2)", [k, value]);
    added = true;
  });
  return added;
}

export async function deleteCustomModel({ providerAlias, id, type = "llm" }) {
  const db = await getDatabase();
  const key = customKey(providerAlias, id, type);
  await withTransaction(db, async tx => {
    await lockKv(tx, "customModels", key);
    await tx.query("DELETE FROM kv WHERE scope = 'customModels' AND key = $1", [key]);
  });
}

// mitmAlias: key=toolName, value=mappings object
export async function getMitmAlias(toolName) {
  if (toolName) {
    const v = await mitmKv.get(toolName);
    return v || {};
  }
  return await mitmKv.getAll();
}

export async function setMitmAliasAll(toolName, mappings) {
  await mitmKv.set(toolName, mappings || {});
}