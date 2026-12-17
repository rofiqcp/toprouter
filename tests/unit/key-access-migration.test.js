// Native PostgreSQL upgrade from schema v7, before API-key access columns.
import pg from "pg";
import { createHash } from "node:crypto";
import { describe, it, expect } from "vitest";
import { isolatedPg } from "../helpers/isolatedPg.js";
const fixture=isolatedPg();

async function writeLegacyDb() {
  const url=new URL(process.env.DATABASE_URL);
  if(!url.pathname.endsWith("_test") || !/search_path=tr_test_/.test(url.searchParams.get("options")||"")) throw Error("Isolated PostgreSQL schema required");
  const pool=new pg.Pool({connectionString:url.href,max:1});
  try {
    const { MIGRATIONS }=await import("@/lib/db/migrations/index.js");
    const { withTransaction }=await import("@/lib/db/queryResults.js");
    await withTransaction(pool,async tx=>{
      for(const migration of MIGRATIONS.filter(m=>m.version<=7)) await migration.up(tx);
      // Initial DDL uses the current schema; reconstruct the v7 column layout.
      await tx.query("ALTER TABLE apikeys DROP COLUMN accessrestricted, DROP COLUMN accessallow");
      await tx.query("INSERT INTO _meta(key,value) VALUES ('schemaVersion','7') ON CONFLICT(key) DO UPDATE SET value=excluded.value");
      for(const [id,key,name,active,date] of [["k1","sk-legacy-one","Default Key",1,"2026-09-01T00:00:00.000Z"],["k2","sk-legacy-two","paused",0,"2026-09-02T00:00:00.000Z"]]){
        await tx.query("INSERT INTO apikeys(id,key,name,machineid,isactive,createdat,keyhash,keylast4) VALUES($1,$2,$3,$4,$5,$6,$7,$8)",[id,key,name,"m",active,date,createHash("sha256").update(key).digest("hex"),key.slice(-4)]);
      }
    });
  } finally {await pool.end();}
}
async function boot() {
  const db=await import("@/lib/db/index.js");
  const { getDatabase }=await import("@/lib/db/driver.js");
  return {db,pool:await getDatabase()};
}

describe("apiKeys access columns: native PostgreSQL upgrade from schema v7", () => {
  it("adds the columns, keeps every row, and reads every existing key as unrestricted", async () => {
    await writeLegacyDb();
    const { db, pool } = await boot();

    const cols = (await pool.query("SELECT column_name FROM information_schema.columns WHERE table_schema=current_schema() AND table_name=$1",["apikeys"])).rows.map(c=>c.column_name);
    expect(cols).toEqual(expect.arrayContaining(["accessrestricted", "accessallow"]));

    const keys = await db.getApiKeys();
    expect(keys.map((k) => [k.id, k.name, k.isActive, k.access])).toEqual([
      ["k1", "Default Key", true, { restricted: false, allow: [] }],
      ["k2", "paused", false, { restricted: false, allow: [] }],
    ]);
    expect(await db.validateApiKey("sk-legacy-one")).toBe(true);
    expect((await db.getApiKeyByKey("sk-legacy-one")).access.restricted).toBe(false);

    const { latestVersion } = await import("@/lib/db/migrations/index.js");
    expect((await pool.query("SELECT value FROM _meta WHERE key='schemaVersion'")).rows[0].value).toBe(String(latestVersion()));
    await fixture.reopen();
    expect((await (await import("@/lib/db/index.js")).getApiKeys()).map(k=>k.id)).toEqual(["k1","k2"]);
  });

  it("persists access through update, new keys default to unrestricted", async () => {
    await writeLegacyDb();
    const { db } = await boot();
    const updated = await db.updateApiKey("k1", { access: { restricted: true, allow: ["Main", "cx/gpt-5"] } });
    expect(updated.access).toEqual({ restricted: true, allow: ["Main", "cx/gpt-5"] });
    expect((await db.getApiKeyById("k1")).access).toEqual({ restricted: true, allow: ["Main", "cx/gpt-5"] });
    // Unrelated updates (pause/resume) keep the access.
    await db.updateApiKey("k1", { isActive: false });
    expect((await db.getApiKeyById("k1")).access.restricted).toBe(true);

    const created = await db.createApiKey("fresh", "machine-1");
    expect(created.access).toEqual({ restricted: false, allow: [] });
    expect((await db.getApiKeyById(created.id)).access).toEqual({ restricted: false, allow: [] });
  });

  it("export/import round-trips access; a backup without access restores unrestricted; malformed access is refused", async () => {
    await writeLegacyDb();
    const { db } = await boot();
    await db.updateApiKey("k1", { access: { restricted: true, allow: ["Main"] } });
    const dump = await db.exportDb();
    expect(dump.apiKeys.find((k) => k.id === "k1").access).toEqual({ restricted: true, allow: ["Main"] });

    await db.importDb(dump);
    expect((await db.getApiKeyById("k1")).access).toEqual({ restricted: true, allow: ["Main"] });

    const legacy = { ...dump, apiKeys: dump.apiKeys.map(({ access, ...rest }) => rest) };
    await db.importDb(legacy);
    expect((await db.getApiKeyById("k1")).access).toEqual({ restricted: false, allow: [] });

    await db.updateApiKey("k1", { access: { restricted: true, allow: ["Main"] } });
    const bad = { ...dump, apiKeys: [{ ...dump.apiKeys[0], access: { restricted: "yes", allow: [] } }] };
    await expect(db.importDb(bad)).rejects.toThrow(/access/);
    // The failed import rolled back: the previous rows are still there.
    expect((await db.getApiKeys()).length).toBe(2);
    expect((await db.getApiKeyById("k1")).access).toEqual({ restricted: true, allow: ["Main"] });
  });
});
