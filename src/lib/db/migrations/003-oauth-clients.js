// Migration 003 — add oauthClients table for TopRouter-as-Device-Authorization-Server.
export default {
  version: 3,
  name: "oauth-clients",
  async up(db) {
    await db.query("\n      CREATE TABLE IF NOT EXISTS oauthclients (\n        id TEXT PRIMARY KEY,\n        name TEXT NOT NULL,\n        label TEXT,\n        isActive INTEGER DEFAULT 1,\n        createdAt TEXT NOT NULL,\n        lastUsedAt TEXT\n      )\n    ");
    await db.query("CREATE INDEX IF NOT EXISTS idx_oc_active ON oauthclients(isActive)");
    console.log("[migration 003] oauthClients created");
  },
};
