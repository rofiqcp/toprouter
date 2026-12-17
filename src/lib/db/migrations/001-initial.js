import { TABLES, buildCreateTableSql } from "../schema.js";

export default {
  version: 1,
  name: "initial",
  async up(db) {
    for (const [name, def] of Object.entries(TABLES)) {
      await db.query(buildCreateTableSql(name, def));
      for (const idx of def.indexes || []) await db.query(idx);
    }
  },
};