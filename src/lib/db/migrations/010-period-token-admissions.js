export default {
  version: 10,
  name: "period-token-admissions",
  async up(db) {
    for (const column of ["reservedtokens", "actualtokens", "chargedtokens"])
      await db.query("ALTER TABLE gatewayadmissions ADD COLUMN IF NOT EXISTS " + column + " BIGINT NOT NULL DEFAULT 0");
    for (const column of ["tokenobserved", "tokenunknown"])
      await db.query("ALTER TABLE gatewayadmissions ADD COLUMN IF NOT EXISTS " + column + " INTEGER NOT NULL DEFAULT 0");
  }
};
