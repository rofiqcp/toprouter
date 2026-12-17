import { firstRow, resultRows, withTransaction } from "../../src/lib/db/queryResults.js";
import { describe, it, expect } from "vitest";
import { isolatedPg } from "../helpers/isolatedPg.js";

const fixture = isolatedPg();
describe("PostgreSQL-only driver", () => {
  it("uses the isolated PostgreSQL schema", async () => {
    const { getDatabase } = await import("@/lib/db/driver.js");
    const db = await getDatabase();
    expect(db.constructor.name).toBe("BoundPool");
    expect(typeof db.query).toBe("function");
    expect(db.run).toBeUndefined();
    expect(db.get).toBeUndefined();
    expect(await db.query("SELECT current_schema() AS name").then(firstRow)).toEqual({ name: fixture.schema });
  });
  it("reuses the initialized connection pool across concurrent calls", async () => {
    const { getDatabase, getDatabaseSync } = await import("@/lib/db/driver.js");
    const [first, second] = await Promise.all([getDatabase(), getDatabase()]);
    expect(first).toBe(second);
    expect(getDatabaseSync()).toBe(first);
  });
  it("passes PostgreSQL operators and literal question marks unchanged to the server", async () => {
    const { getDatabase } = await import("@/lib/db/driver.js");
    const db = await getDatabase();
    const { rows } = await db.query("SELECT $1::text AS literal, $2::jsonb ? $3::text AS present", ["a?b", '{"key":1}', "key"]);
    expect(rows).toEqual([{literal:"a?b",present:true}]);
  });
  it("keeps the same checked-out client throughout a transaction", async () => {
    const { getDatabase } = await import("@/lib/db/driver.js");
    const db = await getDatabase();
    const pid = await withTransaction(db, async tx => {
      const first = (await tx.query("SELECT pg_backend_pid() AS pid")).rows[0].pid;
      const second = (await tx.query("SELECT pg_backend_pid() AS pid")).rows[0].pid;
      expect(first).toBe(second);
      return first;
    });
    expect(Number.isInteger(pid)).toBe(true);
    expect(db.waitingCount).toBe(0);
  });
  it("rolls back a failed transaction", async () => {
    const { getDatabase } = await import("@/lib/db/driver.js");
    const db = await getDatabase();
    await db.query("CREATE TABLE transaction_test (id INTEGER PRIMARY KEY)");
    await expect(withTransaction(db, async tx => {
      await tx.query("INSERT INTO transaction_test VALUES ($1)", [1]);
      throw new Error("rollback test");
    })).rejects.toThrow("rollback test");
    expect(await db.query("SELECT id FROM transaction_test").then(resultRows)).toEqual([]);
  });
});
