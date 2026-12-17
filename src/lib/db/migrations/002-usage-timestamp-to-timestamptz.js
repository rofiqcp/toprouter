export default {
  version: 2,
  name: "usage-timestamp-to-timestamptz",
  async up(db) {
    await db.query("ALTER TABLE usagehistory ALTER COLUMN timestamp TYPE TIMESTAMPTZ USING timestamp::TIMESTAMPTZ");
  },
};
