// Coalesce concurrent reads only; never cache credentials or stale settings.
let pending;
export function fetchDashboardSettings() {
  if (!pending) {
    pending = fetch("/api/settings", { cache: "no-store", signal: AbortSignal.timeout(12000) })
      .then(res => { if (!res.ok) throw new Error(`Settings HTTP ${res.status}`); return res.json(); })
      .finally(() => { pending = undefined; });
  }
  return pending;
}
