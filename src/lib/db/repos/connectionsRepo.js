import { firstRow, resultRows, withTransaction } from "../queryResults.js";
import { v4 as uuidv4 } from "uuid";
import { getDatabase } from "../driver.js";
import { decryptConnectionData, encryptConnectionData } from "../credentialVault.js";
import { parseJson, stringifyJson } from "../helpers/jsonCol.js";

const OPTIONAL_FIELDS = [
  "displayName", "email", "globalPriority", "defaultModel",
  "accessToken", "refreshToken", "expiresAt", "tokenType",
  "scope", "projectId", "apiKey", "testStatus",
  "lastTested", "lastError", "lastErrorAt", "rateLimitedUntil", "expiresIn", "errorCode",
  "consecutiveUseCount", "idToken", "lastRefreshAt",
];

const MODEL_LOCK_PREFIX = "modelLock_";

function resetHealthStateOnActivation(existing, patch) {
  if (patch?.testStatus !== "active") return patch;

  const normalized = {
    ...patch,
    testStatus: "active",
    lastError: Object.hasOwn(patch, "lastError") ? patch.lastError : null,
    lastErrorAt: Object.hasOwn(patch, "lastErrorAt") ? patch.lastErrorAt : null,
    errorCode: null,
    rateLimitedUntil: null,
    backoffLevel: 0,
  };

  for (const key of Object.keys(existing || {})) {
    if (key.startsWith(MODEL_LOCK_PREFIX)) normalized[key] = null;
  }

  return normalized;
}

function rowToConn(row) {
  if (!row) return null;
  const extra = decryptConnectionData(parseJson(row.data, {}), row.id);
  return {
    ...extra,
    id: row.id,
    provider: row.provider,
    authType: row.authType,
    name: row.name,
    email: row.email,
    priority: row.priority ?? null,
    isActive: row.isActive === 1 || row.isActive === true,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function connToRow(c) {
  const { id, provider, authType, name, email, priority, isActive, createdAt, updatedAt, ...rest } = c;
  return {
    id, provider, authType,
    name: name ?? null,
    email: email ?? null,
    priority: priority ?? null,
    isActive: isActive === false ? 0 : 1,
    data: stringifyJson(encryptConnectionData(rest,id)),
    createdAt, updatedAt,
  };
}

async function upsert(db, c) {
  const r = connToRow(c);
  await db.query(
    "INSERT INTO providerconnections(id, provider, authType, name, email, priority, isActive, data, createdAt, updatedAt)\n     VALUES($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)\n     ON CONFLICT(id) DO UPDATE SET\n       provider=excluded.provider, authType=excluded.authType, name=excluded.name,\n       email=excluded.email, priority=excluded.priority, isActive=excluded.isActive,\n       data=excluded.data, updatedAt=excluded.updatedAt",
    [r.id, r.provider, r.authType, r.name, r.email, r.priority, r.isActive, r.data, r.createdAt, r.updatedAt]
  );
}

function deriveConnectionName(data, fallbackName) {
  if (data.provider === "github") {
    return data.providerSpecificData?.githubLogin
      || data.providerSpecificData?.githubEmail
      || data.email
      || data.providerSpecificData?.githubName
      || fallbackName;
  }
  return fallbackName;
}

export async function getProviderConnections(filter = {}) {
  const db = await getDatabase();
  const where = [];
  const params = [];
  if (filter.provider) { where.push("provider = $" + (params.length + 1)); params.push(filter.provider); }
  if (filter.isActive !== undefined) { where.push("isActive = $" + (params.length + 1)); params.push(filter.isActive ? 1 : 0); }
  const sql = `SELECT * FROM providerConnections${where.length ? ` WHERE ${where.join(" AND ")}` : ""}`;
  const rows = await db.query(sql, params).then(resultRows);
  const list = rows.map(rowToConn);
  list.sort((a, b) => (a.priority || 999) - (b.priority || 999));
  return list;
}

export async function getProviderConnectionById(id) {
  const db = await getDatabase();
  const row = await db.query("SELECT * FROM providerconnections WHERE id = $1", [id]).then(firstRow);
  return rowToConn(row);
}

async function reorderInTx(tx, providerId) {
  const list = (await tx.query("SELECT * FROM providerconnections WHERE provider = $1", [providerId]).then(resultRows)).map(rowToConn);
  list.sort((a, b) => {
    const pDiff = (a.priority || 0) - (b.priority || 0);
    if (pDiff !== 0) return pDiff;
    return new Date(b.updatedAt || 0) - new Date(a.updatedAt || 0);
  });
  for (let i = 0; i < list.length; i++) {
    await tx.query("UPDATE providerconnections SET priority = $1 WHERE id = $2", [i + 1, list[i].id]);
  }
}

export async function createProviderConnection(data, { allowDuplicateApiKeyName = false } = {}) {
  const db = await getDatabase();
  const now = new Date().toISOString();
  let result;

  await withTransaction(db, async (db) => {
    const all = (await db.query("SELECT * FROM providerconnections WHERE provider = $1", [data.provider]).then(resultRows)).map(rowToConn);

    let existing = null;
    if (data.authType === "oauth" && data.email) {
      const incomingUsername = data.providerSpecificData?.username;
      const incomingWs = data.providerSpecificData?.chatgptAccountId;
      existing = all.find(c => {
        if (c.authType !== "oauth" || c.email !== data.email) return false;

        // Codex may issue multiple OAuth grants for one email. Only merge
        // grants that identify the same ChatGPT workspace/account.
        if (data.provider === "codex") {
          const existingWs = c.providerSpecificData?.chatgptAccountId;
          return !!incomingWs && !!existingWs && incomingWs === existingWs;
        }

        const existingWs = c.providerSpecificData?.chatgptAccountId;
        if (incomingWs && existingWs) return incomingWs === existingWs;
        if (incomingWs && !existingWs) return false;
        if (!incomingWs && existingWs) return false;

        const existingUsername = c.providerSpecificData?.username;
        if (incomingUsername && existingUsername) return incomingUsername === existingUsername;
        if (incomingUsername || existingUsername) return false;
        return true;
      });
    } else if (data.authType === "apikey" && data.name && !allowDuplicateApiKeyName) {
      existing = all.find(c => c.authType === "apikey" && c.name === data.name);
    }
    // access_token: never dedup — user manages duplicates manually

    if (existing) {
      const normalized = resetHealthStateOnActivation(existing, data);
      const merged = { ...existing, ...normalized, updatedAt: now };
      await upsert(db, merged);
      result = merged;
      return;
    }

    let connectionName = data.name || null;
    if (!connectionName && (data.authType === "oauth" || data.authType === "access_token")) {
      connectionName = deriveConnectionName(data, data.email || `Account ${all.length + 1}`);
    }
    let connectionPriority = data.priority;
    if (!connectionPriority) {
      connectionPriority = all.reduce((m, c) => Math.max(m, c.priority || 0), 0) + 1;
    }

    const conn = {
      id: uuidv4(),
      provider: data.provider,
      authType: data.authType || "oauth",
      name: connectionName,
      priority: connectionPriority,
      isActive: data.isActive !== undefined ? data.isActive : true,
      createdAt: now,
      updatedAt: now,
    };
    for (const f of OPTIONAL_FIELDS) {
      if (data[f] !== undefined && data[f] !== null) conn[f] = data[f];
    }
    if (data.providerSpecificData && Object.keys(data.providerSpecificData).length > 0) {
      conn.providerSpecificData = data.providerSpecificData;
    }
    if (data.email !== undefined) conn.email = data.email;

    await upsert(db, conn);
    await reorderInTx(db, data.provider);
    result = conn;
  });

  return result;
}

export async function updateProviderConnection(id, data) {
  const db = await getDatabase();
  let result;
  await withTransaction(db, async (db) => {
    const row = await db.query("SELECT * FROM providerconnections WHERE id = $1 FOR UPDATE", [id]).then(firstRow);
    if (!row) { result = null; return; }
    const existing = rowToConn(row);
    const normalized = resetHealthStateOnActivation(existing, data);
    const merged = { ...existing, ...normalized, updatedAt: new Date().toISOString() };
    await upsert(db, merged);
    if (data.priority !== undefined) await reorderInTx(db, existing.provider);
    result = merged;
  });
  return result;
}

export async function deleteProviderConnection(id) {
  const db = await getDatabase();
  let ok = false;
  await withTransaction(db, async (db) => {
    const row = await db.query("SELECT provider FROM providerconnections WHERE id = $1", [id]).then(firstRow);
    if (!row) return;
    await db.query("DELETE FROM providerconnections WHERE id = $1", [id]);
    await reorderInTx(db, row.provider);
    ok = true;
  });
  return ok;
}

export async function deleteProviderConnectionsByProvider(providerId) {
  const db = await getDatabase();
  const before = await db.query("SELECT COUNT(*) AS n FROM providerconnections WHERE provider = $1", [providerId]).then(firstRow);
  await db.query("DELETE FROM providerconnections WHERE provider = $1", [providerId]);
  return before?.n || 0;
}

export async function reorderProviderConnections(providerId) {
  const db = await getDatabase();
  await withTransaction(db, async (tx) => { await reorderInTx(tx, providerId); });
}

export async function cleanupProviderConnections() {
  const db = await getDatabase();
  const fieldsToCheck = [
    "displayName", "email", "globalPriority", "defaultModel",
    "accessToken", "refreshToken", "expiresAt", "tokenType",
    "scope", "projectId", "apiKey", "testStatus",
    "lastTested", "lastError", "lastErrorAt", "rateLimitedUntil", "expiresIn",
    "consecutiveUseCount",
  ];
  let cleaned = 0;
  await withTransaction(db, async (db) => {
    const rows = await db.query("SELECT * FROM providerconnections").then(resultRows);
    for (const row of rows) {
      const conn = rowToConn(row);
      let dirty = false;
      for (const f of fieldsToCheck) {
        if (conn[f] === null || conn[f] === undefined) {
          if (f in conn) { delete conn[f]; cleaned++; dirty = true; }
        }
      }
      if (conn.providerSpecificData && Object.keys(conn.providerSpecificData).length === 0) {
        delete conn.providerSpecificData;
        cleaned++;
        dirty = true;
      }
      if (dirty) await upsert(db, conn);
    }
  });
  return cleaned;
}
