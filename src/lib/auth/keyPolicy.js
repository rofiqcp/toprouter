// Exact, typed targets avoid collisions between model IDs, combos and web providers.
const TARGET = /^(?:model:[^/\s:]+\/[^\s]+|combo:[^\r\n]+|provider:[^\s:]+)$/;
export function normalizeKeyPolicy(input) {
  if (input == null) return { restricted: false, allow: [], expiresAt: null };
  if (typeof input !== "object" || Array.isArray(input)) throw new TypeError("Invalid key policy");
  if (typeof input.restricted !== "boolean") throw new TypeError("restricted must be boolean");
  const allow = input.allow ?? [];
  if (!Array.isArray(allow) || allow.length > 500 ||
      allow.some(x => typeof x !== "string" || x.length > 512 || !TARGET.test(x) || x !== x.trim()))
    throw new TypeError("Invalid key allowlist");
  const expiresAt = input.expiresAt == null ? null : new Date(input.expiresAt);
  if (expiresAt && !Number.isFinite(expiresAt.getTime())) throw new TypeError("Invalid key expiry");
  const quota = normalizeQuota(input.quota);
  if (input.note != null && (typeof input.note !== "string" || input.note.length > 1000)) throw new TypeError("Invalid key note");
  const note = input.note?.trim();
  return { restricted: input.restricted, allow: [...new Set(allow)], expiresAt: expiresAt?.toISOString() ?? null, ...(quota ? { quota } : {}), ...(note ? { note } : {}) };
}
export function decodeKeyPolicy(raw) {
  if (raw == null) return normalizeKeyPolicy(null);
  try { return normalizeKeyPolicy(typeof raw === "string" ? JSON.parse(raw) : raw); }
  catch { return { restricted: true, allow: [], expiresAt: "1970-01-01T00:00:00.000Z" }; }
}
export function keyPolicyActive(policy, now = Date.now()) {
  return !policy.expiresAt || Date.parse(policy.expiresAt) > now;
}
export function keyPolicyAllows(policy, target, now = Date.now()) {
  return keyPolicyActive(policy, now) && (!policy.restricted || (typeof target === "string" && policy.allow.includes(target)));
}


export function normalizeQuota(input) {
  if (input == null) return null;
  if (typeof input !== "object" || Array.isArray(input)) throw new TypeError("Invalid quota");
  const quota = {};
  for (const [field, maximum] of Object.entries({ requestsPerMinute: 100000, requestsPerDay: 10000000,
    maxConcurrent: 10000, dailyBudgetMicros: 1000000000000, weeklyBudgetMicros: 1000000000000, monthlyBudgetMicros: 1000000000000, reserveMicros: 1000000000000, dailyTokenBudget: 1000000000000, weeklyTokenBudget: 1000000000000, monthlyTokenBudget: 1000000000000, reserveTokens: 1000000000000 })) {
    if (input[field] == null) continue;
    if (!Number.isSafeInteger(input[field]) || input[field] < 1 || input[field] > maximum)
      throw new TypeError("Invalid quota: " + field);
    quota[field] = input[field];
  }
  for (const [fields, reserve] of [
    [["dailyBudgetMicros", "weeklyBudgetMicros", "monthlyBudgetMicros"], "reserveMicros"],
    [["dailyTokenBudget", "weeklyTokenBudget", "monthlyTokenBudget"], "reserveTokens"],
  ]) {
    const budgets = fields.map(f => quota[f]).filter(v => v != null);
    if (Boolean(budgets.length) !== (quota[reserve] != null) ||
        budgets.some(v => quota[reserve] > v)) throw new TypeError("Budget requires a valid per-request reservation: " + reserve);
  }
  return Object.keys(quota).length ? quota : null;
}
