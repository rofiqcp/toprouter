// API DTO names are independent of PostgreSQL's unquoted lowercase identifiers.
// These functions only consume a native pg Result; they do not execute or translate SQL.
const COLUMN_MAP = {
  authtype: "authType",
  isactive: "isActive",
  createdat: "createdAt",
  updatedat: "updatedAt",
  apikey: "apiKey",
  machineid: "machineId",
  keyhash: "keyHash",
  keylast4: "keyLast4",
  accessrestricted: "accessRestricted",
  accessallow: "accessAllow",
  lastusedat: "lastUsedAt",
  maxts: "maxTs",
  accesstoken: "accessToken",
  refreshtoken: "refreshToken",
  expiresat: "expiresAt",
  tokenType: "tokenType",
  tokentype: "tokenType",
  teststatus: "testStatus",
  lasttested: "lastTested",
  lasterror: "lastError",
  lasterrorat: "lastErrorAt",
  ratelimiteduntil: "rateLimitedUntil",
  expiresin: "expiresIn",
  errorcode: "errorCode",
  consecutiveusecount: "consecutiveUseCount",
  idtoken: "idToken",
  lastrefreshat: "lastRefreshAt",
  defaultmodel: "defaultModel",
  displayname: "displayName",
  globalpriority: "globalPriority",
  prompttokens: "promptTokens",
  completiontokens: "completionTokens",
  connectionid: "connectionId",
  baseurl: "baseUrl",
  providerspecificdata: "providerSpecificData",
  datekey: "dateKey",
  authType: "authType",
};

function mapEntityRow(row) {
  if (!row || typeof row !== "object") return row;
  const keys = Object.keys(row);
  if (!keys.some(k => Object.hasOwn(COLUMN_MAP, k) && COLUMN_MAP[k] !== k)) return row;
  const out = {};
  for (const k of keys) {
    const mapped = Object.hasOwn(COLUMN_MAP, k) ? COLUMN_MAP[k] : k;
    out[mapped] = row[k];
  }
  return out;
}


export function firstRow(result) {
  return result.rows.length ? mapEntityRow(result.rows[0]) : undefined;
}
export function resultRows(result) {
  return result.rows.map(mapEntityRow);
}
export async function withTransaction(pool, fn) {
  const client = await pool.connect();
  let releaseError;
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    try { await client.query("ROLLBACK"); } catch (rollbackError) { releaseError = rollbackError; }
    throw error;
  } finally {
    client.release(releaseError);
  }
}
