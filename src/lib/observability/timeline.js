/**
 * P1 diagnostic timeline for a single provider attempt.
 * Structured, metadata-only milestones (never prompts, headers or credentials).
 * Clock injection keeps boundary/rollback behaviour deterministic in tests.
 */
export function createTraceTimeline(startedAt = Date.now(), clock = () => Date.now(), maxEvents = 80) {
  const origin = Number.isFinite(startedAt) ? startedAt : Date.now();
  const events = [];
  let previousMs = origin;
  let dropped = 0;
  const mark = (kind, status = null) => {
    if (!/^[a-z][a-z0-9_]{0,45}$/.test(String(kind))) return null;
    const raw = Number(clock());
    const now = Number.isFinite(raw) ? Math.max(previousMs, origin, raw) : previousMs;
    if (events.length >= maxEvents) { dropped++; return null; }
    const event = {
      kind, at: new Date(now).toISOString(),
      afterMs: Math.round(now - origin),
      sincePreviousMs: Math.round(now - previousMs),
    };
    if (Number.isInteger(status) && status >= 100 && status <= 599) event.status = status;
    events.push(event);
    previousMs = now;
    return event;
  };
  return { events, mark, get dropped() { return dropped; } };
}
export function markTrace(context, kind, status) {
  try { return context?.timeline?.mark(kind, status) || null; }
  catch { return null; } // Logging must never break proxy requests.
}
