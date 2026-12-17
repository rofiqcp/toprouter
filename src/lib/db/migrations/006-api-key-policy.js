import { resultRows } from "../queryResults.js";
export default {
  version: 6,
  name: "api-key-policy",
  async up(db) {
    const columns = await db.query("SELECT column_name FROM information_schema.columns WHERE table_schema=current_schema() AND table_name='apikeys'").then(resultRows);
    if (!columns.some(c => String(c.column_name || c.name).toLowerCase() === "policy"))
      await db.query("ALTER TABLE apikeys ADD COLUMN policy TEXT");
  },
};
