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
import { isKeyExpired, limitPeriodBounds } from "../../../shared/utils/keyLimits.js";
import { usageKeyIdentity } from "../helpers/usageIdentity.js";

const fingerprint = value => createHash("sha256").update(String(value)).digest("hex");
const newSecret = () => "sk-tr-" + randomBytes(32).toString("base64url");
const sentinel = hash => "hash:" + hash; // compatibility with legacy NOT NULL key column
const SENTINEL = /^hash:([a-f0-9]{64})$/;

// pg returns unquoted identifiers in lowercase; queryResults maps only the
// columns it knows. An explicitly set camelCase value (even null) wins.
const col = (row, name) => (Object.hasOwn(row, name) ? row[name] : row[name.toLowerCase()]);

// Upstream 9Router per-key usage limit: { type: "usd"|"tokens", value, reset }.
function limitFromColumns(row) {
  const type = col(row, "limitType");
  const value = Number(col(row, "limitValue"));
  if (!type || !(value > 0)) return null;
  return { type, value, reset: col(row, "limitReset") || "never" };
}
function limitToColumns(limit) {
  return limit ? [limit.type, limit.value, limit.reset] : [null, null, null];
}

// Usage rows store "fp:" + SHA256(raw key) (see helpers/usageIdentity.js), so a
// key's usage identity is derivable from its stored fingerprint without the secret.
function usageIdentityOfRow(row) {
  if (!row) return null;
  const keyHash = col(row, "keyHash");
  if (keyHash) return "fp:" + keyHash;
  const sentinelHash = typeof row.key === "string" ? SENTINEL.exec(row.key)?.[1] : null;
  return sentinelHash ? "fp:" + sentinelHash : usageKeyIdentity(row.key);
}

function rowToKey(row) {
  if (!row) return null;
  const hashed = typeof row.key === "string" && row.key.startsWith("hash:");
  const out = {
    id: row.id,
    // Legacy raw keys must stay visible to existing CLI setup flows until rotated.
    key: hashed ? null : row.key,
    maskedKey: hashed ? "sk-tr-••••" + (col(row, "keyLast4") || "????") : null,
    legacy: !hashed,
    name: row.name,
    note: row.note || null,
    machineId: col(row, "machineId"),
    isActive: col(row, "isActive") === 1 || col(row, "isActive") === true,
    createdAt: col(row, "createdAt"),
    policy: decodeKeyPolicy(row.policy),
    access: keyAccessFromColumns(col(row, "accessRestricted"), col(row, "accessAllow")),
    limit: limitFromColumns(row),
    expiresAt: col(row, "expiresAt") || null,
  };
  // Non-enumerable: never serialized to API responses, but lets
  // getApiKeyPeriodUsage(record, ...) find usage of hashed keys.
  Object.defineProperty(out, "usageIdentity", { value: usageIdentityOfRow(row), enumerable: false });
  return out;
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

/**
 * TopRouter key policy (3rd arg) + upstream per-key `{ limit, expiresAt }`
 * (4th arg, already validated by validateKeyLimitInput()).
 */
export async function createApiKey(name, machineId, policy = null, limits = {}) {
  const normalizedPolicy = normalizeKeyPolicy(policy);
  if (!machineId) throw new Error("machineId is required");
  const db = await getDatabase();
  const key = newSecret();
  const hash = fingerprint(key);
  const limit = limits?.limit || null;
  const expiresAt = limits?.expiresAt || null;
  const [limitType, limitValue, limitReset] = limitToColumns(limit);
  const accessCols = keyAccessToColumns(KEY_ACCESS_UNRESTRICTED);
  const apiKey = {
    id: uuidv4(), key, name,
    machineId, isActive: true, createdAt: new Date().toISOString(),
    keyHash: hash, keyLast4: key.slice(-4),
  };
  await db.query("INSERT INTO apikeys(id, key, keyHash, keyLast4, name, machineId, isActive, createdAt, policy, accessRestricted, accessAllow, note, limitType, limitValue, limitReset, expiresAt) VALUES($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)",
    [apiKey.id, sentinel(hash), hash, apiKey.keyLast4, name, machineId, 1, apiKey.createdAt, JSON.stringify(normalizedPolicy), accessCols.accessRestricted, accessCols.accessAllow,
      null, limitType, limitValue, limitReset, expiresAt]);
  // The response to the CREATE request is the only time the raw secret exists.
  return {
    ...rowToKey({
      ...apiKey, key: sentinel(hash), isActive: 1, policy: normalizedPolicy,
      accessRestricted: accessCols.accessRestricted, accessAllow: accessCols.accessAllow,
      note: null, limitType, limitValue, limitReset, expiresAt,
    }),
    key, legacy: false,
  };
}
export async function updateApiKey(id, data) {
  const db = await getDatabase();
  let result = null;
  await withTransaction(db, async tx => {
    const row = await tx.query("SELECT * FROM apikeys WHERE id = $1", [id]).then(firstRow);
    if (!row) return;
    const name = data.name !== undefined ? String(data.name) : row.name;
    const isActive = data.isActive !== undefined ? Boolean(data.isActive) : col(row, "isActive") === 1 || col(row, "isActive") === true;
    // Never copy a returned null or a user-controlled key into the original secret column.
    const policy = data.policy === undefined ? decodeKeyPolicy(row.policy) : normalizeKeyPolicy(data.policy);
    const access = data.access === undefined ? keyAccessFromColumns(col(row, "accessRestricted"), col(row, "accessAllow")) : data.access;
    const accessCols = keyAccessToColumns(access);
    // Upstream note / limit / expiry: only fields present in `data` change.
    const note = data.note !== undefined ? (data.note == null || data.note === "" ? null : String(data.note)) : (row.note ?? null);
    const limit = data.limit !== undefined ? (data.limit || null) : limitFromColumns(row);
    const expiresAt = data.expiresAt !== undefined ? (data.expiresAt || null) : (col(row, "expiresAt") || null);
    const [limitType, limitValue, limitReset] = limitToColumns(limit);
    await tx.query("UPDATE apikeys SET name = $1, isActive = $2, policy = $3, accessRestricted = $4, accessAllow = $5, note = $6, limitType = $7, limitValue = $8, limitReset = $9, expiresAt = $10 WHERE id = $11",
      [name, isActive ? 1 : 0, JSON.stringify(policy), accessCols.accessRestricted, accessCols.accessAllow, note, limitType, limitValue, limitReset, expiresAt, id]);
    result = rowToKey({
      ...row, name, isActive: isActive ? 1 : 0, policy,
      accessRestricted: accessCols.accessRestricted, accessAllow: accessCols.accessAllow,
      note, limitType, limitValue, limitReset, expiresAt,
    });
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
  const row = await db.query("SELECT id, isActive, policy, expiresAt FROM apikeys WHERE keyHash = $1", [fingerprint(key)]).then(firstRow)
    || await db.query("SELECT id, isActive, policy, expiresAt FROM apikeys WHERE key = $1 AND keyHash IS NULL", [key]).then(firstRow);
  if (!row) return null;
  return {
    id: row.id,
    isActive: col(row, "isActive") === 1 || col(row, "isActive") === true,
    policy: decodeKeyPolicy(row.policy),
    expiresAt: col(row, "expiresAt") || null,
  };
}
export async function validateStaticApiKey(key) {
  const record = await findStaticApiKey(key);
  // Both expiries apply: TopRouter's policy.expiresAt and upstream's key expiresAt.
  return Boolean(record?.isActive && keyPolicyActive(record.policy) && !isKeyExpired(record));
}

// Accepts a key record (from getApiKeyById/getApiKeyByKey/getApiKeys), a raw
// key, a "hash:" sentinel or an "fp:" usage identity.
async function resolveUsageIdentity(ref) {
  if (ref && typeof ref === "object") {
    if (ref.usageIdentity) return ref.usageIdentity;
    if (ref.key) return resolveUsageIdentity(ref.key);
    if (!ref.id) return null;
    const db = await getDatabase();
    return usageIdentityOfRow(await db.query("SELECT key, keyHash FROM apikeys WHERE id = $1", [ref.id]).then(firstRow));
  }
  if (typeof ref !== "string" || !ref || ref.length > 8192) return null;
  const sentinelHash = SENTINEL.exec(ref)?.[1];
  return sentinelHash ? "fp:" + sentinelHash : usageKeyIdentity(ref);
}

/**
 * Spend of a key in its limit's current reset period: { cost, tokens }.
 * Usage rows identify keys by fingerprint ("fp:<sha256>"), never by raw secret,
 * so hashed keys must be passed as a record (their `key` is null).
 */
export async function getApiKeyPeriodUsage(keyOrRecord, reset, now = new Date()) {
  const identity = await resolveUsageIdentity(keyOrRecord);
  if (!identity) return { cost: 0, tokens: 0 };
  const db = await getDatabase();
  const { start } = limitPeriodBounds(reset, now);
  const params = start ? [identity, start.toISOString()] : [identity];
  const row = await db.query(
    "SELECT COALESCE(SUM(cost), 0) AS cost, COALESCE(SUM(COALESCE(promptTokens, 0) + COALESCE(completionTokens, 0)), 0) AS tokens FROM usagehistory WHERE apiKey = $1" + (start ? " AND timestamp >= $2" : ""),
    params
  ).then(firstRow);
  return { cost: Number(row?.cost) || 0, tokens: Number(row?.tokens) || 0 };
}
