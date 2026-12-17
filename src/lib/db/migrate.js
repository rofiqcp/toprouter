import { firstRow, resultRows, withTransaction } from "./queryResults.js";
import fs from "node:fs";
import path from "node:path";
import { LEGACY_FILES, DB_DIR } from "./paths.js";
import { TABLES, buildCreateTableSql } from "./schema.js";
import { MIGRATIONS, latestVersion } from "./migrations/index.js";
import { getMetaSync, setMetaSync } from "./helpers/metaStore.js";
import { makeBackupDir, backupFile, pruneOldBackups } from "./backup.js";
import { getAppVersion } from "./version.js";
import { encryptConnectionData } from "./credentialVault.js";
import { stringifyJson } from "./helpers/jsonCol.js";

const MIGRATED_MARKER = path.join(DB_DIR, ".migrated-from-json");
const _migratedPools = new WeakSet();

export class MigrationAborted extends Error {
  constructor(message, droppedRows) {
    super(message);
    this.name = "MigrationAborted";
    this.droppedRows = droppedRows;
  }
}

async function importWithAssertion(database, tableName, rows, insertFn, rowMeta) {
  const dropped = [];
  for (const row of rows) {
    try { await insertFn(row); }
    catch (err) { dropped.push({ ...rowMeta(row), reason: err.message }); }
  }
  const r = await database.query(`SELECT COUNT(*) as c FROM ${tableName}`).then(firstRow);
  const inserted = Number(r?.c ?? 0);
  if (inserted !== rows.length) {
    console.warn(`[DB][migrate] ${tableName} row-count mismatch: expected ${rows.length}, got ${inserted}. Dropped:`, dropped);
    throw new MigrationAborted(`${tableName} row-count mismatch: expected ${rows.length}, got ${inserted}`, dropped);
  }
}

function readJsonSafe(file) {
  if (!fs.existsSync(file)) return null;
  try { return JSON.parse(fs.readFileSync(file, "utf-8")); } catch { return null; }
}

async function isFreshDb(database) {
  try {
    const row = await database.query(`SELECT COUNT(*) as c FROM _meta`).then(firstRow);
    return !row || Number(row.c) === 0;
  } catch {
    return true;
  }
}

async function runVersionedMigrations(database) {
  await database.query(buildCreateTableSql("_meta", TABLES._meta));

  let result = { applied: 0, from: 0, to: 0 };
  await withTransaction(database, async (tx) => {
    // Next.js build/runtime may initialize the DB from multiple processes at once.
    // Serialize the version check + migrations on PostgreSQL so only one process
    // can observe/apply a pending schema version.
    await tx.query(
        "SELECT pg_advisory_xact_lock(hashtext($1)) AS locked",
        ["toprouter:schema-migration"],
      ).then(firstRow);

    const current = parseInt((await getMetaSync(tx, "schemaVersion", "0")), 10) || 0;
    const target = latestVersion();
    if (current >= target) {
      result = { applied: 0, from: current, to: current };
      return;
    }

    const pending = MIGRATIONS.filter((m) => m.version > current);
    let lastApplied = current;
    for (const m of pending) {
      await m.up(tx);
      await setMetaSync(tx, "schemaVersion", String(m.version));
      lastApplied = m.version;
      console.log(`[DB][migrate] applied #${m.version} ${m.name}`);
    }
    result = { applied: pending.length, from: current, to: lastApplied };
  });
  return result;
}

async function syncSchemaFromTables(database) {
  for (const [tableName, def] of Object.entries(TABLES)) {
    await database.query(buildCreateTableSql(tableName, def));

    try {
      const existing = await database.query("SELECT column_name AS name FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = $1", [tableName.toLowerCase()]).then(resultRows);

      if (existing && existing.length > 0) {
        const existingNames = new Set(existing.map((r) => r.name));
        for (const [colName, colDef] of Object.entries(def.columns)) {
          if (!existingNames.has(colName.toLowerCase())) {
            const safeDef = colDef
              .replace(/PRIMARY KEY/i, "")
              .replace(/UNIQUE/i, "")
              .trim();
            try {
              await database.query(`ALTER TABLE ${tableName} ADD COLUMN ${colName} ${safeDef}`);
              console.log(`[DB][sync] +column ${tableName}.${colName}`);
            } catch (e) {
              console.warn(`[DB][sync] add column ${tableName}.${colName} failed: ${e.message}`);
            }
          }
        }
      }
    } catch {
      // Versioned migrations remain the primary schema source.
    }

    for (const idx of def.indexes || []) {
      try { await database.query(idx); } catch {}
    }
  }
}

async function importLegacyMain(database, data) {
  if (!data || typeof data !== "object") return;

  if (data.settings) {
    await database.query("INSERT INTO settings(id, data) VALUES(1, $1) ON CONFLICT(id) DO UPDATE SET data = excluded.data", [stringifyJson(data.settings)]);
  }

  await importWithAssertion(database, "providerConnections", data.providerConnections || [], async (c) => {
    const { id, provider, authType, name, email, priority, isActive, createdAt, updatedAt, ...rest } = c;
    await database.query(
      "INSERT INTO providerconnections(id, provider, authType, name, email, priority, isActive, data, createdAt, updatedAt) VALUES($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) ON CONFLICT (id) DO UPDATE SET provider = EXCLUDED.provider, authtype = EXCLUDED.authtype, name = EXCLUDED.name, email = EXCLUDED.email, priority = EXCLUDED.priority, isactive = EXCLUDED.isactive, data = EXCLUDED.data, createdat = EXCLUDED.createdat, updatedat = EXCLUDED.updatedat",
      [id, provider, authType || "oauth", name || null, email || null, priority || null, isActive === false ? 0 : 1, stringifyJson(encryptConnectionData(rest,id)), createdAt || new Date().toISOString(), updatedAt || new Date().toISOString()]
    );
  }, (c) => ({ id: c.id ?? null, provider: c.provider ?? null, name: c.name ?? null }));

  await importWithAssertion(database, "providerNodes", data.providerNodes || [], async (n) => {
    const { id, type, name, createdAt, updatedAt, ...rest } = n;
    await database.query(
      "INSERT INTO providernodes(id, type, name, data, createdAt, updatedAt) VALUES($1, $2, $3, $4, $5, $6) ON CONFLICT (id) DO UPDATE SET type = EXCLUDED.type, name = EXCLUDED.name, data = EXCLUDED.data, createdat = EXCLUDED.createdat, updatedat = EXCLUDED.updatedat",
      [id, type || null, name || null, stringifyJson(rest), createdAt || new Date().toISOString(), updatedAt || new Date().toISOString()]
    );
  }, (n) => ({ id: n.id ?? null, type: n.type ?? null, name: n.name ?? null }));

  await importWithAssertion(database, "proxyPools", data.proxyPools || [], async (p) => {
    const { id, isActive, testStatus, createdAt, updatedAt, ...rest } = p;
    await database.query(
      "INSERT INTO proxypools(id, isActive, testStatus, data, createdAt, updatedAt) VALUES($1, $2, $3, $4, $5, $6) ON CONFLICT (id) DO UPDATE SET isactive = EXCLUDED.isactive, teststatus = EXCLUDED.teststatus, data = EXCLUDED.data, createdat = EXCLUDED.createdat, updatedat = EXCLUDED.updatedat",
      [id, isActive === false ? 0 : 1, testStatus || "unknown", stringifyJson(rest), createdAt || new Date().toISOString(), updatedAt || new Date().toISOString()]
    );
  }, (p) => ({ id: p.id ?? null }));

  await importWithAssertion(database, "apiKeys", data.apiKeys || [], async (k) => {
    await database.query(
      "INSERT INTO apikeys(id, key, name, machineId, isActive, createdAt) VALUES($1, $2, $3, $4, $5, $6) ON CONFLICT (id) DO UPDATE SET key = EXCLUDED.key, name = EXCLUDED.name, machineid = EXCLUDED.machineid, isactive = EXCLUDED.isactive, createdat = EXCLUDED.createdat",
      [k.id, k.key, k.name || null, k.machineId || null, k.isActive === false ? 0 : 1, k.createdAt || new Date().toISOString()]
    );
  }, (k) => ({ id: k.id ?? null, name: k.name ?? null }));

  await importWithAssertion(database, "combos", data.combos || [], async (c) => {
    await database.query(
      "INSERT INTO combos(id, name, kind, models, context_limit, output_limit, createdAt, updatedAt) VALUES($1, $2, $3, $4, $5, $6, $7, $8) ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, kind = EXCLUDED.kind, models = EXCLUDED.models, context_limit = EXCLUDED.context_limit, output_limit = EXCLUDED.output_limit, createdat = EXCLUDED.createdat, updatedat = EXCLUDED.updatedat",
      [c.id, c.name, c.kind || null, stringifyJson(c.models || []), c.tokenLimits?.contextWindow ?? null, c.tokenLimits?.maxOutput ?? null, c.createdAt || new Date().toISOString(), c.updatedAt || new Date().toISOString()]
    );
  }, (c) => ({ id: c.id ?? null, name: c.name ?? null }));

  for (const [alias, model] of Object.entries(data.modelAliases || {})) {
    await database.query("INSERT INTO kv(scope, key, value) VALUES('modelAliases', $1, $2) ON CONFLICT (scope, key) DO UPDATE SET value = EXCLUDED.value", [alias, stringifyJson(model)]);
  }
  for (const m of data.customModels || []) {
    const k = `${m.providerAlias}|${m.id}|${m.type || "llm"}`;
    await database.query("INSERT INTO kv(scope, key, value) VALUES('customModels', $1, $2) ON CONFLICT (scope, key) DO UPDATE SET value = EXCLUDED.value", [k, stringifyJson(m)]);
  }
  for (const [tool, mappings] of Object.entries(data.mitmAlias || {})) {
    await database.query("INSERT INTO kv(scope, key, value) VALUES('mitmAlias', $1, $2) ON CONFLICT (scope, key) DO UPDATE SET value = EXCLUDED.value", [tool, stringifyJson(mappings || {})]);
  }
  for (const [provider, models] of Object.entries(data.pricing || {})) {
    await database.query("INSERT INTO kv(scope, key, value) VALUES('pricing', $1, $2) ON CONFLICT (scope, key) DO UPDATE SET value = EXCLUDED.value", [provider, stringifyJson(models || {})]);
  }
}

async function importLegacyUsage(database, data) {
  if (!data || typeof data !== "object") return;
  for (const e of data.history || []) {
    const t = e.tokens || {};
    await database.query(
      "INSERT INTO usagehistory(timestamp, provider, model, connectionId, apiKey, endpoint, promptTokens, completionTokens, cost, status, tokens, meta) VALUES($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)",
      [
        e.timestamp || new Date().toISOString(),
        e.provider || null, e.model || null, e.connectionId || null, e.apiKey || null, e.endpoint || null,
        t.prompt_tokens || t.input_tokens || 0,
        t.completion_tokens || t.output_tokens || 0,
        e.cost || 0,
        e.status || "ok",
        stringifyJson(t),
        stringifyJson({}),
      ]
    );
  }
  for (const [dateKey, day] of Object.entries(data.dailySummary || {})) {
    await database.query("INSERT INTO usagedaily(dateKey, data) VALUES($1, $2) ON CONFLICT (datekey) DO UPDATE SET data = EXCLUDED.data", [dateKey, stringifyJson(day)]);
  }
  if (typeof data.totalRequestsLifetime === "number") {
    await setMetaSync(database, "totalRequestsLifetime", String(data.totalRequestsLifetime));
  }
}

async function importLegacyDisabled(database, data) {
  if (!data || typeof data.disabled !== "object") return;
  for (const [provider, ids] of Object.entries(data.disabled)) {
    await database.query("INSERT INTO kv(scope, key, value) VALUES('disabledModels', $1, $2) ON CONFLICT (scope, key) DO UPDATE SET value = EXCLUDED.value", [provider, stringifyJson(ids || [])]);
  }
}

async function importLegacyDetails(database, data) {
  if (!data || !Array.isArray(data.records)) return;
  for (const r of data.records) {
    await database.query(
      "INSERT INTO requestdetails(id, timestamp, provider, model, connectionId, status, data) VALUES($1, $2, $3, $4, $5, $6, $7) ON CONFLICT (id) DO UPDATE SET timestamp = EXCLUDED.timestamp, provider = EXCLUDED.provider, model = EXCLUDED.model, connectionid = EXCLUDED.connectionid, status = EXCLUDED.status, data = EXCLUDED.data",
      [r.id, r.timestamp || new Date().toISOString(), r.provider || null, r.model || null, r.connectionId || null, r.status || null, stringifyJson(r)]
    );
  }
}

export async function runMigrationOnce(database) {
  if (_migratedPools.has(database)) return;
  _migratedPools.add(database);

  const fresh = await isFreshDb(database);

  const migInfo = await runVersionedMigrations(database);

  await syncSchemaFromTables(database);

  const alreadyImported = fs.existsSync(MIGRATED_MARKER);
  const legacyMain = readJsonSafe(LEGACY_FILES.main);
  const legacyUsage = readJsonSafe(LEGACY_FILES.usage);
  const legacyDisabled = readJsonSafe(LEGACY_FILES.disabled);
  const legacyDetails = readJsonSafe(LEGACY_FILES.details);
  const hasLegacy = !!(legacyMain || legacyUsage || legacyDisabled || legacyDetails);

  if (fresh && hasLegacy && !alreadyImported) {
    const t0 = Date.now();
    const backupDir = makeBackupDir("migrate-from-json");
    for (const f of Object.values(LEGACY_FILES)) backupFile(f, backupDir);

    try {
      await withTransaction(database, async (tx) => {
        await importLegacyMain(tx, legacyMain);
        await importLegacyUsage(tx, legacyUsage);
        await importLegacyDisabled(tx, legacyDisabled);
        await importLegacyDetails(tx, legacyDetails);
        await setMetaSync(tx, "appVersion", getAppVersion());
        await setMetaSync(tx, "migratedAt", new Date().toISOString());
      });
    } catch (err) {
      if (err instanceof MigrationAborted) {
        console.error(`[DB][migrate] aborted: ${err.message} | legacy JSON kept | backup: ${backupDir}`);
      }
      throw err;
    }

    try { fs.writeFileSync(MIGRATED_MARKER, new Date().toISOString()); } catch {}
    pruneOldBackups();
    console.log(`[DB][migrate] JSON → PostgreSQL in ${Date.now() - t0}ms | legacy JSON kept at DATA_DIR | backup: ${backupDir}`);
    return;
  }

  if (fresh) {
    await setMetaSync(database, "appVersion", getAppVersion());
    return;
  }

  const oldVer = await getMetaSync(database, "appVersion", null);
  const newVer = getAppVersion();
  if (oldVer !== newVer) await setMetaSync(database, "appVersion", newVer);
  if (oldVer !== newVer || migInfo.applied > 0) {
    console.log("[DB][migrate] PostgreSQL schema", migInfo.from, "→", migInfo.to, "| app", newVer);
  }
}
