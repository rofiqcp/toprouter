// Memory only. Share GETs in flight, retain only explicitly selected catalog data.
const reads = new Map();
export function invalidateCatalog() { reads.clear(); }
if (typeof window !== "undefined") {
  window.addEventListener("customModelChanged", invalidateCatalog);
  window.addEventListener("pagehide", invalidateCatalog);
}
export function readDashboard(url, ttl = 0, timeout = 12000) {
  const hit = reads.get(url);
  if (hit && hit.until > Date.now()) return hit.promise;
  const entry = { until: Infinity };
  entry.promise = fetch(url, {cache:"no-store", signal:AbortSignal.timeout(timeout)})
    .then(response => {
      if (!response.ok) throw new Error("HTTP " + response.status);
      return response.json();
    }).then(data => {
      entry.until = Date.now() + ttl;
      return data;
    }).finally(() => {
      if (reads.get(url) === entry && (!ttl || entry.until === Infinity)) reads.delete(url);
    });
  reads.set(url, entry);
  if (reads.size > 160) {
    for (const [key, value] of reads) if (value.until <= Date.now()) reads.delete(key);
  }
  return entry.promise;
}
