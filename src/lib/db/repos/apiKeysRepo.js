/**
 * Gateway API key storage.
 * New keys: 256-bit random tokens; SHA256 lookup digest only, never recoverable.
 * Legacy keys stay readable/valid for existing CLI configurations until rotated.
 */
import { randomBytes, createHash } from "node:crypto";
import { v4 as uuidv4 } from "uuid";
import { getAdapter } from "../driver.js";
import { verifyAccessToken } from "../../oauth/server/oauthServer.js";

const fingerprint = value => createHash("sha256").update(String(value)).digest("hex");
const newSecret = () => "sk-tr-" + randomBytes(32).toString("base64url");
const sentinel = hash => "hash:" + hash; // compatibility with legacy NOT NULL key column
function rowToKey(row) {
  if (!row) return null;
  const hashed = typeof row.key === "string" && row.key.startsWith("hash:");
  return {
    id: row.id,
    // Legacy raw keys must stay visible to existing CLI setup flows until rotated.
    key: hashed ? null : row.key,
    maskedKey: hashed ? "sk-tr-••••" + (row.keyLast4 || "????") : null,
    legacy: !hashed,
    name: row.name,
    machineId: row.machineId,
    isActive: row.isActive === 1 || row.isActive === true,
    createdAt: row.createdAt,
  };
}
export async function getApiKeys() {
  const db = await getAdapter();
  const rows = await db.all("SELECT * FROM apiKeys ORDER BY createdAt ASC");
  return rows.map(rowToKey);
}
export async function getApiKeyById(id) {
  const db = await getAdapter();
  return rowToKey(await db.get("SELECT * FROM apiKeys WHERE id = ?", [id]));
}
export async function createApiKey(name, machineId) {
  if (!machineId) throw new Error("machineId is required");
  const db = await getAdapter();
  const key = newSecret();
  const hash = fingerprint(key);
  const apiKey = {
    id: uuidv4(), key, name,
    machineId, isActive: true, createdAt: new Date().toISOString(),
    keyHash: hash, keyLast4: key.slice(-4),
  };
  await db.run("INSERT INTO apiKeys(id, key, keyHash, keyLast4, name, machineId, isActive, createdAt) VALUES(?, ?, ?, ?, ?, ?, ?, ?)",
    [apiKey.id, sentinel(hash), hash, apiKey.keyLast4, name, machineId, 1, apiKey.createdAt]);
  // The response to the CREATE request is the only time the raw secret exists.
  return { ...rowToKey({ ...apiKey, key: sentinel(hash), isActive: 1 }), key, legacy: false };
}
export async function updateApiKey(id, data) {
  const db = await getAdapter();
  let result = null;
  await db.transaction(async tx => {
    const row = await tx.get("SELECT * FROM apiKeys WHERE id = ?", [id]);
    if (!row) return;
    const name = data.name !== undefined ? String(data.name) : row.name;
    const isActive = data.isActive !== undefined ? Boolean(data.isActive) : row.isActive === 1 || row.isActive === true;
    // Never copy a returned null or a user-controlled key into the original secret column.
    await tx.run("UPDATE apiKeys SET name = ?, isActive = ? WHERE id = ?", [name, isActive ? 1 : 0, id]);
    result = rowToKey({ ...row, name, isActive: isActive ? 1 : 0 });
  });
  return result;
}
export async function rotateApiKey(id) {
  const db = await getAdapter();
  const key = newSecret();
  const hash = fingerprint(key);
  let result = null;
  await db.transaction(async tx => {
    const row = await tx.get("SELECT * FROM apiKeys WHERE id = ?", [id]);
    if (!row) return;
    await tx.run("UPDATE apiKeys SET key=?, keyHash=?, keyLast4=? WHERE id=?",
      [sentinel(hash), hash, key.slice(-4), id]);
    result = { ...rowToKey({ ...row, key: sentinel(hash), keyHash: hash, keyLast4: key.slice(-4) }), key, legacy: false };
  });
  return result;
}
export async function deleteApiKey(id) {
  const db = await getAdapter();
  const res = await db.run("DELETE FROM apiKeys WHERE id = ?", [id]);
  return (res?.changes ?? 0) > 0;
}
export async function validateApiKey(key) {
  if (!key) return false;
  const oauthPayload = await validateOAuthAccessToken(key);
  if (oauthPayload) return true;
  return await validateStaticApiKey(key);
}
export async function validateOAuthAccessToken(key) {
  if (!key) return null;
  try { return await verifyAccessToken(key); }
  catch { return null; }
}
export async function validateStaticApiKey(key) {
  if (!key || typeof key !== "string" || key.length > 8192) return false;
  const db = await getAdapter();
  const row = await db.get("SELECT isActive FROM apiKeys WHERE keyHash = ?", [fingerprint(key)]);
  if (row) return row.isActive === 1 || row.isActive === true;
  // Legacy-imported rows with empty hash may exist during phased upgrades.
  if (key.startsWith("hash:")) return false;
  const legacy = await db.get("SELECT isActive FROM apiKeys WHERE key = ? AND keyHash IS NULL", [key]);
  return legacy?.isActive === 1 || legacy?.isActive === true;
}
