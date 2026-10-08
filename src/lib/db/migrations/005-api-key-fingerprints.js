// Transitional migration: legacy secrets keep working until rotated, new keys
// use only a SHA256 fingerprint. Existing key column is NOT NULL/UNIQUE in the
// original schema; hashed rows store a non-secret sentinel in that column.
import { createHash } from "node:crypto";
const digest = secret => createHash("sha256").update(secret).digest("hex");
const migration005 = {
  version: 5,
  name: "api-key-fingerprints",
  async up(db) {
    // Introspect BEFORE ALTER. PostgreSQL aborts the enclosing transaction on
    // any SQL error, even if JavaScript catches that error.
    const columns = db.driver === "pg"
      ? await db.all("SELECT column_name FROM information_schema.columns WHERE table_name = 'apikeys'")
      : await db.all("PRAGMA table_info(apiKeys)");
    const existing = new Set(columns.map(c => String(c.column_name || c.name || "").toLowerCase()));
    for (const column of ["keyHash", "keyLast4"]) {
      if (!existing.has(column.toLowerCase()))
        await db.exec("ALTER TABLE apiKeys ADD COLUMN " + column + " TEXT");
    }
    const rows = await db.all("SELECT id, key FROM apiKeys WHERE keyHash IS NULL");
    for (const row of rows) {
      if (typeof row.key !== "string" || !row.key) continue;
      await db.run("UPDATE apiKeys SET keyHash=?, keyLast4=? WHERE id=?",
        [digest(row.key), row.key.slice(-4), row.id]);
    }
    await db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_ak_keyhash ON apiKeys(keyHash)");
    console.log("[migration 005] API key fingerprint index created; legacy keys remain valid until rotated");
  },
};

export default migration005;
