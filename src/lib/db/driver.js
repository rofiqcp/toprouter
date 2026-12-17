import { ensureDirs } from "./paths.js";

const state = globalThis._toprouterPg ||= { instance: null, initPromise: null };

async function initDatabase() {
  ensureDirs();
  if (!process.env.DATABASE_URL) throw Error("[DB] DATABASE_URL is missing");
  const { createPool } = await import("./pool.js");
  const pool = await createPool();
  try {
    const { runMigrationOnce } = await import("./migrate.js");
    await runMigrationOnce(pool);
    const { migrateCredentialVault } = await import("./credentialVault.js");
    await migrateCredentialVault(pool);
    return pool;
  } catch (error) {
    await pool.end().catch(() => {});
    throw error;
  }
}

export async function getDatabase() {
  if (process.env.TOPROUTER_PROCESS_ROLE === "frontend") throw Error("[DB] Frontend database access is disabled");
  if (state.instance) return state.instance;
  if (!state.initPromise) {
    state.initPromise = initDatabase().then(pool => {
      state.instance = pool;
      return pool;
    }).catch(error => {
      state.initPromise = null;
      throw error;
    });
  }
  return state.initPromise;
}

export function getDatabaseSync() {
  if (process.env.TOPROUTER_PROCESS_ROLE === "frontend") throw Error("[DB] Frontend database access is disabled");
  if (!state.instance) throw Error("[DB] PostgreSQL pool not initialized");
  return state.instance;
}
