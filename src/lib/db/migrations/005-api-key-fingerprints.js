import { resultRows } from "../queryResults.js";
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
    const columns = await db.query("SELECT column_name FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'apikeys'").then(resultRows);
    const existing = new Set(columns.map(c => String(c.column_name || c.name || "").toLowerCase()));
    for (const column of ["keyHash", "keyLast4"]) {
      if (!existing.has(column.toLowerCase()))
        await db.query("ALTER TABLE apiKeys ADD COLUMN " + column + " TEXT");
    }
    const rows = await db.query("SELECT id, key FROM apikeys WHERE keyHash IS NULL").then(resultRows);
    for (const row of rows) {
      if (typeof row.key !== "string" || !row.key) continue;
      await db.query("UPDATE apikeys SET keyHash=$1, keyLast4=$2 WHERE id=$3",
        [digest(row.key), row.key.slice(-4), row.id]);
    }
    await db.query("CREATE UNIQUE INDEX IF NOT EXISTS idx_ak_keyhash ON apikeys(keyHash)");
    console.log("[migration 005] API key fingerprint index created; legacy keys remain valid until rotated");
  },
};

export default migration005;
