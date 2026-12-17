// Migration 004 — identical usage events can legitimately finish in the same millisecond.
// The old unique index collapsed concurrent requests and under-counted usage.
export default {
  version: 4,
  name: "remove-usage-dedup-index",
  async up(db) {
    await db.query(`DROP INDEX IF EXISTS idx_usage_dedup`);
    console.log("[migration 004] removed unsafe usage dedup index");
  },
};
