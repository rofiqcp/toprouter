import { TABLES, buildCreateTableSql } from "../schema.js";
export default {
  version: 7,
  name: "gateway-admissions",
  async up(db) {
    const table = TABLES.gatewayadmissions;
    await db.query(buildCreateTableSql("gatewayadmissions", table));
    for (const index of table.indexes) await db.query(index);
  },
};
