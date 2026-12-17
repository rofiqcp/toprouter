import { firstRow, resultRows } from "../../src/lib/db/queryResults.js";
// PostgreSQL schema migration regression tests.
import fs from "node:fs";
import path from "node:path";
import { describe, it, expect } from "vitest";
import { isolatedPg } from "../helpers/isolatedPg.js";
const fixture = isolatedPg();

describe("Schema migrations", () => {
  it("fresh DB → applies migrations & stamps schemaVersion", async () => {
    const { getDatabase } = await import("@/lib/db/driver.js");
    const { latestVersion } = await import("@/lib/db/migrations/index.js");
    const db = await getDatabase();
    const row = await db.query(`SELECT value FROM _meta WHERE key='schemaVersion'`).then(firstRow);
    expect(parseInt(row.value, 10)).toBe(latestVersion());

    const tables = (await db.query(`SELECT table_name AS name FROM information_schema.tables WHERE table_schema=current_schema()`).then(resultRows)).map(t => t.name);
    expect(tables).toEqual(expect.arrayContaining([
      "_meta", "settings", "providerconnections", "providernodes",
      "proxypools", "apikeys", "combos", "kv", "usagehistory", "usagedaily", "requestdetails",
    ]));
  });

  it("existing DB at older schemaVersion → re-applies pending migrations on restart", async () => {
    // 1st boot
    const { getDatabase } = await import("@/lib/db/driver.js");
    const db = await getDatabase();
    await db.query("INSERT INTO settings(id, data) VALUES(1, $1) ON CONFLICT(id) DO UPDATE SET data = excluded.data", ['{"foo":"bar"}']);
    await db.query(`UPDATE _meta SET value = '0' WHERE key = 'schemaVersion'`);
    const db2 = await fixture.reopen();
    const { latestVersion } = await import("@/lib/db/migrations/index.js");
    const row = await db2.query(`SELECT value FROM _meta WHERE key='schemaVersion'`).then(firstRow);
    expect(parseInt(row.value, 10)).toBe(latestVersion());

    const settings = await db2.query(`SELECT data FROM settings WHERE id=1`).then(firstRow);
    expect(JSON.parse(settings.data)).toEqual({ foo: "bar" });
  });

  it("fresh DB + legacy db.json → imports data automatically", async () => {
    // Simulate user upgrading: place legacy JSON in DATA_DIR before first boot
    const legacy = {
      settings: { foo: "legacy-value" },
      apiKeys: [{ id: "k1", key: "abc", name: "test", createdAt: new Date().toISOString() }],
      modelAliases: { "gpt-4": "gpt-4-turbo" },
    };
    fs.writeFileSync(path.join(fixture.dir, "db.json"), JSON.stringify(legacy));

    const { getDatabase } = await import("@/lib/db/driver.js");
    const db = await getDatabase();

    const settings = await db.query(`SELECT data FROM settings WHERE id=1`).then(firstRow);
    expect(JSON.parse(settings.data)).toEqual({ foo: "legacy-value" });

    const keys = await db.query("SELECT * FROM apikeys").then(resultRows);
    expect(keys).toHaveLength(1);
    expect(keys[0].key).toBe("abc");

    const aliases = await db.query(`SELECT * FROM kv WHERE scope='modelAliases'`).then(resultRows);
    expect(aliases).toHaveLength(1);
  });

  it("auto-sync re-creates missing index when DB lacks it", async () => {
    const { getDatabase } = await import("@/lib/db/driver.js");
    const db = await getDatabase();
    await db.query(`DROP INDEX IF EXISTS idx_pn_type`);
    expect((await db.query(`SELECT indexname AS name FROM pg_indexes WHERE schemaname=current_schema() AND tablename='providernodes'`).then(resultRows)).map(i => i.name)).not.toContain("idx_pn_type");
    const db2 = await fixture.reopen();
    const idx = (await db2.query(`SELECT indexname AS name FROM pg_indexes WHERE schemaname=current_schema() AND tablename='providernodes'`).then(resultRows)).map(i => i.name);
    expect(idx).toContain("idx_pn_type");
  });
});
