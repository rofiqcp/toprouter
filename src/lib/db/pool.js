import pg from "pg";

const positiveInt = (value, fallback, max) => {
  const n = Number(value);
  return Number.isSafeInteger(n) && n > 0 ? Math.min(n, max) : fallback;
};

export function createPool() {
  const url = process.env.DATABASE_URL;
  if (!url) throw Error("[DB] DATABASE_URL is missing");
  if (!/^postgres(?:ql)?:$/.test(new URL(url).protocol)) throw Error("[DB] PostgreSQL connection URL required");
  const pool = new pg.Pool({
    connectionString: url,
    max: positiveInt(process.env.PG_MAX_CONNECTIONS, 16, 100),
    idleTimeoutMillis: positiveInt(process.env.PG_IDLE_TIMEOUT_MS, 10000, 120000),
    connectionTimeoutMillis: positiveInt(process.env.PG_CONNECTION_TIMEOUT_MS, 5000, 30000),
    query_timeout: positiveInt(process.env.PG_QUERY_TIMEOUT_MS, 30000, 300000),
    statement_timeout: positiveInt(process.env.PG_STATEMENT_TIMEOUT_MS, 30000, 300000),
    application_name: process.env.PG_APPLICATION_NAME || "toprouter",
  });
  pool.on("error", error => console.error("[DB] Idle PostgreSQL connection failed:", error.code || error.name));
  return pool;
}
