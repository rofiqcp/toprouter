import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { beforeEach, afterEach, vi } from "vitest";

// A separate PostgreSQL schema and DATA_DIR for each test. Never use production.
export function isolatedPg() {
  let pool, schema, dir, created = false;
  beforeEach(async () => {
    const url = new URL(process.env.DATABASE_URL || "postgresql://localhost/missing");
    if (!/^postgres(?:ql)?:$/.test(url.protocol) || !url.pathname.endsWith("_test")) {
      throw new Error("An isolated *_test PostgreSQL database is required");
    }
    pool = new pg.Pool({ connectionString: url.href, max: 1 });
    schema = `tr_test_${randomUUID().replace(/-/g, "")}`;
    await pool.query(`CREATE SCHEMA "${schema}"`);
    created = true;
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "toprouter-pg-test-"));
    url.searchParams.set("options", `-c search_path=${schema}`);
    vi.stubEnv("DATABASE_URL", url.href);
    vi.stubEnv("DATA_DIR", dir);
    delete global._toprouterPg;
    vi.resetModules();
  });
  afterEach(async () => {
    try {
      await global._toprouterPg?.instance?.end?.();
    } finally {
      delete global._toprouterPg;
      vi.resetModules();
      vi.unstubAllEnvs();
      try {
        if (created) await pool.query(`DROP SCHEMA "${schema}" CASCADE`);
      } finally {
        await pool?.end();
        if (dir) fs.rmSync(dir, { recursive: true, force: true });
        created = false;
        pool = schema = dir = undefined;
      }
    }
  });
  return {
    async reopen() {
      await global._toprouterPg?.instance?.end?.();
      delete global._toprouterPg;
      vi.resetModules();
      const { getDatabase } = await import("@/lib/db/driver.js");
      return getDatabase();
    },
    get dir() { return dir; },
    get schema() { return schema; },
  };
}
