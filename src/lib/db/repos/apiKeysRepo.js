import { firstRow, resultRows, withTransaction } from "../queryResults.js";
/**
 * Gateway API key storage.
 * New keys: 256-bit random tokens; SHA256 lookup digest only, never recoverable.
 * Legacy keys stay readable/valid for existing CLI configurations until rotated.
 */
import { randomBytes, createHash } from "node:crypto";
import { v4 as uuidv4 } from "uuid";
import { getDatabase } from "../driver.js";
import { normalizeKeyPolicy, decodeKeyPolicy, keyPolicyActive } from "../../auth/keyPolicy.js";
import { verifyAccessToken } from "../../oauth/server/oauthServer.js";
import { keyAccessFromColumns, keyAccessToColumns } from "../../../shared/utils/keyAccess.js";
import { KEY_ACCESS_UNRESTRICTED } from "../../../shared/constants/keyAccess.js";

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
    policy: decodeKeyPolicy(row.policy),
    access: keyAccessFromColumns(row.accessRestricted, row.accessAllow),
  };
}
export async function getApiKeys() {
  const db = await getDatabase();
  const rows = await db.query("SELECT * FROM apikeys ORDER BY createdAt ASC").then(resultRows);
  return rows.map(rowToKey);
}
export async function getApiKeyById(id) {
  const db = await getDatabase();
  return rowToKey(await db.query("SELECT * FROM apikeys WHERE id = $1", [id]).then(firstRow));
}
// Used by the /v1 handlers to read the presented key's access settings.
// New keys are looked up by SHA256 digest; legacy raw keys keep working.
export async function getApiKeyByKey(key) {
  if (!key || typeof key !== "string" || key.length > 8192 || key.startsWith("hash:")) return null;
  const db = await getDatabase();
  const row = await db.query("SELECT * FROM apikeys WHERE keyHash = $1", [fingerprint(key)]).then(firstRow)
    || await db.query("SELECT * FROM apikeys WHERE key = $1 AND keyHash IS NULL", [key]).then(firstRow);
  return rowToKey(row);
}

export async function createApiKey(name, machineId, policy = null) {
  const normalizedPolicy = normalizeKeyPolicy(policy);
  if (!machineId) throw new Error("machineId is required");
  const db = await getDatabase();
  const key = newSecret();
  const hash = fingerprint(key);
  const apiKey = {
    id: uuidv4(), key, name,
    machineId, isActive: true, createdAt: new Date().toISOString(),
    keyHash: hash, keyLast4: key.slice(-4),
  };
  const accessCols = keyAccessToColumns(KEY_ACCESS_UNRESTRICTED);
  await db.query("INSERT INTO apikeys(id, key, keyHash, keyLast4, name, machineId, isActive, createdAt, policy, accessRestricted, accessAllow) VALUES($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)",
    [apiKey.id, sentinel(hash), hash, apiKey.keyLast4, name, machineId, 1, apiKey.createdAt, JSON.stringify(normalizedPolicy), accessCols.accessRestricted, accessCols.accessAllow]);
  // The response to the CREATE request is the only time the raw secret exists.
  return { ...rowToKey({ ...apiKey, key: sentinel(hash), isActive: 1, policy: normalizedPolicy }), key, legacy: false };
}
export async function updateApiKey(id, data) {
  const db = await getDatabase();
  let result = null;
  await withTransaction(db, async tx => {
    const row = await tx.query("SELECT * FROM apikeys WHERE id = $1", [id]).then(firstRow);
    if (!row) return;
    const name = data.name !== undefined ? String(data.name) : row.name;
    const isActive = data.isActive !== undefined ? Boolean(data.isActive) : row.isActive === 1 || row.isActive === true;
    // Never copy a returned null or a user-controlled key into the original secret column.
    const policy = data.policy === undefined ? decodeKeyPolicy(row.policy) : normalizeKeyPolicy(data.policy);
    const access = data.access === undefined ? keyAccessFromColumns(row.accessRestricted, row.accessAllow) : data.access;
    const accessCols = keyAccessToColumns(access);
    await tx.query("UPDATE apikeys SET name = $1, isActive = $2, policy = $3, accessRestricted = $4, accessAllow = $5 WHERE id = $6", [name, isActive ? 1 : 0, JSON.stringify(policy), accessCols.accessRestricted, accessCols.accessAllow, id]);
    result = rowToKey({ ...row, name, isActive: isActive ? 1 : 0, policy, accessRestricted: accessCols.accessRestricted, accessAllow: accessCols.accessAllow });
  });
  return result;
}
export async function rotateApiKey(id) {
  const db = await getDatabase();
  const key = newSecret();
  const hash = fingerprint(key);
  let result = null;
  await withTransaction(db, async tx => {
    const row = await tx.query("SELECT * FROM apikeys WHERE id = $1", [id]).then(firstRow);
    if (!row) return;
    await tx.query("UPDATE apikeys SET key=$1, keyHash=$2, keyLast4=$3 WHERE id=$4",
      [sentinel(hash), hash, key.slice(-4), id]);
    result = { ...rowToKey({ ...row, key: sentinel(hash), keyHash: hash, keyLast4: key.slice(-4) }), key, legacy: false };
  });
  return result;
}
export async function deleteApiKey(id) {
  const db = await getDatabase();
  const res = await db.query("DELETE FROM apikeys WHERE id = $1", [id]);
  return (res?.rowCount ?? 0) > 0;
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
export async function findStaticApiKey(key) {
  if (!key || typeof key !== "string" || key.length > 8192 || key.startsWith("hash:")) return null;
  const db = await getDatabase();
  const row = await db.query("SELECT id, isActive, policy FROM apikeys WHERE keyHash = $1", [fingerprint(key)]).then(firstRow)
    || await db.query("SELECT id, isActive, policy FROM apikeys WHERE key = $1 AND keyHash IS NULL", [key]).then(firstRow);
  if (!row) return null;
  return { id: row.id, isActive: row.isActive === 1 || row.isActive === true, policy: decodeKeyPolicy(row.policy) };
}
export async function validateStaticApiKey(key) {
  const record = await findStaticApiKey(key);
  return Boolean(record?.isActive && keyPolicyActive(record.policy));
}
