import { appendFile, open } from "node:fs/promises";
import { join } from "node:path";

const FILE = "toprouter-credit-usage.jsonl";
const MAX_READ = 8 * 1024 * 1024;

export function readCreditSnapshot(result) {
  const info = result?._meta?.["codebuddy.ai/turnUsage"];
  const total = info?.total;
  if (info?.version !== 1 || info.scope !== "turn" || info.kind !== "snapshot" ||
      !["known", "partial"].includes(total?.creditStatus) ||
      typeof total.credits !== "number" || !Number.isFinite(total.credits) || total.credits < 0 ||
      typeof info.requestId !== "string" || !info.requestId || info.requestId.length > 128) return null;
  return { requestId: info.requestId, credits: total.credits, status: total.creditStatus };
}

export async function recordCodebuddyCredits(home, snapshot) {
  if (!snapshot) return;
  await appendFile(join(home, FILE), JSON.stringify({
    ...snapshot, at: new Date().toISOString(),
  }) + "\n", { encoding: "utf8", mode: 0o600 });
}

export function summarizeCodebuddyCredits(text, now = Date.now(), truncated = false) {
  const windows = [24, 168, 720].map(hours => ({ hours, reported: 0, credits: 0, partial: 0 }));
  const seen = new Set();
  for (const line of text.trim().split("\n").reverse()) {
    let row;
    try { row = JSON.parse(line); } catch { continue; }
    if (!row || typeof row.requestId !== "string" || seen.has(row.requestId) ||
        !["known", "partial"].includes(row.status) ||
        typeof row.credits !== "number" || !Number.isFinite(row.credits) || row.credits < 0) continue;
    const at = Date.parse(row.at);
    if (!Number.isFinite(at) || at > now || at < now - 720 * 3600000) continue;
    seen.add(row.requestId);
    for (const w of windows) if (at >= now - w.hours * 3600000) {
      w.reported++;
      w.credits += row.credits;
      if (row.status === "partial") w.partial++;
    }
  }
  return { windows: windows.map(w => ({
    ...w, credits: w.reported ? Math.round(w.credits * 10000) / 10000 : null,
  })), truncated };
}

export async function getCodebuddyCreditUsage(home, now = Date.now()) {
  let file;
  try {
    file = await open(join(home, FILE), "r");
    const { size } = await file.stat();
    const length = Math.min(size, MAX_READ);
    const buffer = Buffer.alloc(length);
    const { bytesRead } = await file.read(buffer, 0, length, size - length);
    let text = buffer.subarray(0, bytesRead).toString("utf8");
    if (size > length) text = text.slice(text.indexOf("\n") + 1);
    return summarizeCodebuddyCredits(text, now, size > length);
  } catch (error) {
    if (error.code === "ENOENT") return summarizeCodebuddyCredits("", now);
    return null;
  } finally { await file?.close(); }
}
