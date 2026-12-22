// apiKeys.key and combos.name are UNIQUE, so PostgreSQL already indexes them.
export default {
  version: 12,
  name: "drop-duplicate-indexes",
  async up(db) {
    await db.query("DROP INDEX IF EXISTS idx_ak_key");
    await db.query("DROP INDEX IF EXISTS idx_combo_name");
  },
};
