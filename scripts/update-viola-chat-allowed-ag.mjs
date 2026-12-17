import { getComboByName, updateCombo } from "../src/lib/db/repos/combosRepo.js";
import { getDatabase } from "../src/lib/db/driver.js";

const before = await getComboByName("VIOLA-CHAT");
if (!before) throw new Error("Production Combo VIOLA-CHAT not found");
const old = [
  "ag/gemini-3.5-flash-extra-low",
  "ag/gemini-3-flash-agent",
  "ag/gemini-3.5-flash-low",
];
const target = [
  "ag/gemini-3.8-flash-low",
  "ag/gemini-3.8-flash-medium",
  "ag/gemini-3.8-flash-high",
];
if (JSON.stringify(before.models) !== JSON.stringify(old)
 && JSON.stringify(before.models) !== JSON.stringify(target)) {
  throw new Error("VIOLA-CHAT has changed concurrently. Refusing to overwrite");
}
if (JSON.stringify(before.models) !== JSON.stringify(target)) {
  const updated = await updateCombo(before.id, { models: target });
  if (!updated) throw new Error("VIOLA-CHAT update did not commit");
}
const after = await getComboByName("VIOLA-CHAT");
if (JSON.stringify(after?.models) !== JSON.stringify(target)) {
  throw new Error("Readback verification failed");
}
console.log("VIOLA_CHAT_COMBO_UPDATED",
  JSON.stringify({before:before.models, after:after.models, name:after.name}));
process.exit(0);
