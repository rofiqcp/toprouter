import { resultRows } from "../src/lib/db/queryResults.js";
import { getCombos } from "../src/lib/db/repos/combosRepo.js";
import { getSettings } from "../src/lib/db/repos/settingsRepo.js";
import { getDatabase } from "../src/lib/db/driver.js";

const db = await getDatabase();
const combos = await getCombos();
const settings = await getSettings();
console.log("DATABASE_DRIVER", db.driver);
console.log("COMBO_DEFINITIONS", JSON.stringify(combos.map(({name, models, kind, updatedAt}) => ({name, models, kind, updatedAt}))));
console.log("COMBO_STRATEGIES", JSON.stringify(settings.comboStrategies || {}));
console.log("CAPACITY_ADAPTER", JSON.stringify(settings.capacityAdapter || {}));
const rows = await db.query("SELECT timestamp, provider, model, status, data FROM requestdetails ORDER BY timestamp DESC LIMIT 160").then(resultRows);
console.log("DETAILS_ROW_COUNT", rows.length);
for (const row of rows) {
  let d = {};
  try { d = typeof row.data === "string" ? JSON.parse(row.data) : row.data || {}; } catch {}
  console.log("TRACE", JSON.stringify({
    ts:row.timestamp,
    provider:row.provider,
    model:row.model,
    status:row.status,
    combo:d.routeGroup?.comboName,
    strategy:d.routeGroup?.strategy,
    attempt:d.routeGroup?.attemptIndex,
  }));
}
const usage = await db.query("SELECT timestamp,provider,model,status FROM usagehistory ORDER BY timestamp DESC LIMIT 100").then(resultRows);
console.log("USAGE_LAST_100", JSON.stringify(usage));
process.exit(0);
