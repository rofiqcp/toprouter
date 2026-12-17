import { resultRows } from "../queryResults.js";
export default {
  version: 9,
  name: "combo-token-limits",
  async up(db) {
    const columns = await db.query("SELECT column_name FROM information_schema.columns WHERE table_schema=current_schema() AND table_name='combos'").then(resultRows);
    const names = new Set(columns.map(c => String(c.column_name || c.name).toLowerCase()));
    for (const column of ["context_limit", "output_limit"]) {
      if (!names.has(column)) await db.query("ALTER TABLE combos ADD COLUMN " + column + " INTEGER");
    }
  },
};
