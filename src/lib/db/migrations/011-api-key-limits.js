// Upstream 9Router v0.6.x per-key metadata: free-text note, one usage limit
// (USD or tokens per reset period) and an expiry date. All nullable, so every
// existing key keeps today's behaviour (no note, unlimited, never expires).
// TopRouter's own key policy (allowlist, policy.expiresAt, quota) is untouched.
export default {
  version: 11,
  name: "api-key-limits",
  async up(db) {
    for (const [column, type] of [
      ["note", "TEXT"],
      ["limitType", "TEXT"],
      ["limitValue", "REAL"],
      ["limitReset", "TEXT"],
      ["expiresAt", "TEXT"],
    ]) {
      await db.query("ALTER TABLE apikeys ADD COLUMN IF NOT EXISTS " + column + " " + type);
    }
    // Period-usage lookups for key limits filter usage rows by key identity + time.
    await db.query("CREATE INDEX IF NOT EXISTS idx_uh_key_ts ON usagehistory(apiKey, timestamp)");
  },
};
