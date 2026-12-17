import { resultRows } from "../queryResults.js";
export default {
  version: 8,
  name: "api-key-access",
  async up(db) {
    const columns = await db.query("SELECT column_name FROM information_schema.columns WHERE table_schema=current_schema() AND table_name='apikeys'").then(resultRows);
    const has = name => columns.some(c => String(c.column_name || c.name).toLowerCase() === name);
    if (!has("accessrestricted"))
      await db.query("ALTER TABLE apikeys ADD COLUMN accessRestricted INTEGER DEFAULT 0");
    if (!has("accessallow"))
      await db.query("ALTER TABLE apikeys ADD COLUMN accessAllow TEXT");
  },
};