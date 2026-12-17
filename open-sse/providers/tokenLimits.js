// Context includes input and generated tokens; output is a separate ceiling.
const MAX_TOKEN_LIMIT = 100000000;
const FIELDS = ["contextWindow", "maxOutput"];

export function validateTokenLimits(value) {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new TypeError("Token limits must be an object or null (Auto)");
  }
  const limits = {};
  for (const key of FIELDS) {
    const n = value[key];
    if (n == null) continue;
    if (!Number.isSafeInteger(n) || n < 1 || n > MAX_TOKEN_LIMIT) {
      throw new TypeError(key + " must be a positive integer up to " + MAX_TOKEN_LIMIT);
    }
    limits[key] = n;
  }
  if (limits.contextWindow && limits.maxOutput && limits.maxOutput > limits.contextWindow) {
    throw new TypeError("Maximum output cannot exceed the context window");
  }
  return Object.keys(limits).length ? limits : null;
}

// Provider metadata is untrusted: accept recognized fields and valid numbers only.
export function reportedTokenLimits(model) {
  const context = model?.context_length ?? model?.contextWindow ?? model?.contextLength ??
    model?.limit?.context ?? model?.capabilities?.contextWindow;
  const output = model?.max_completion_tokens ?? model?.max_output_tokens ??
    model?.maxOutput ?? model?.limit?.output ?? model?.capabilities?.maxOutput;
  const good = n => Number.isSafeInteger(n) && n > 0 && n <= MAX_TOKEN_LIMIT;
  return {
    ...(good(context) ? { contextWindow: context } : {}),
    ...(good(output) ? { maxOutput: output } : {}),
  };
}

export function applyModelTokenLimits(base, custom, live) {
  const caps = { ...base, ...reportedTokenLimits(custom?.reportedTokenLimits),
    ...reportedTokenLimits(live), ...reportedTokenLimits(custom?.tokenLimits) };
  if (caps.contextWindow && caps.maxOutput) caps.maxOutput = Math.min(caps.maxOutput, caps.contextWindow);
  return caps;
}

// A combo override is a ceiling, never a promise beyond its smallest member.
export function applyComboTokenLimits(auto, manual) {
  const out = {};
  for (const key of FIELDS) {
    const detected = auto?.[key];
    if (Number.isFinite(detected) && detected > 0) {
      const cap = manual?.[key];
      out[key] = Number.isFinite(cap) && cap > 0 ? Math.min(detected, cap) : detected;
    }
  }
  if (out.contextWindow && out.maxOutput) out.maxOutput = Math.min(out.maxOutput, out.contextWindow);
  return out;
}

export function comboTokenLimits(combo, combosByName, resolveCaps, aliases = {}, visiting = new Set()) {
  if (!combo || visiting.has(combo.name)) return {};
  visiting.add(combo.name);
  let contextWindow = Infinity, maxOutput = Infinity;
  try {
    for (const seat of combo.models || []) {
      if (typeof seat !== "string" || !seat.trim()) continue;
      const nested = combosByName.get(seat);
      const caps = nested ? comboTokenLimits(nested, combosByName, resolveCaps, aliases, visiting)
        : resolveCaps(Object.hasOwn(aliases, seat) ? aliases[seat] : seat);
      if (Number.isFinite(caps?.contextWindow)) contextWindow = Math.min(contextWindow, caps.contextWindow);
      if (Number.isFinite(caps?.maxOutput)) maxOutput = Math.min(maxOutput, caps.maxOutput);
    }
  } finally { visiting.delete(combo.name); }
  return applyComboTokenLimits({contextWindow, maxOutput}, combo.tokenLimits);
}

// Keep OpenAI-compatible and nested metadata identical.
export function publishTokenLimits(entry, caps) {
  if (!caps) return entry;
  if (Number.isFinite(caps.contextWindow)) entry.context_length = caps.contextWindow;
  if (Number.isFinite(caps.maxOutput)) entry.max_completion_tokens = caps.maxOutput;
  entry.capabilities = { ...entry.capabilities, ...caps };
  return entry;
}
