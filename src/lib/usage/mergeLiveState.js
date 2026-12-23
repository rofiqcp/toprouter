// Merges the live-usage snapshots of the two processes that serve requests.
function addCounts(target, source = {}) {
  for (const [key, value] of Object.entries(source)) {
    if (typeof value === "number") target[key] = (target[key] || 0) + value;
    else target[key] = addCounts({ ...(target[key] || {}) }, value);
  }
  return target;
}

export function mergeState(local, remote) {
  if (!remote) return local;
  const seen = new Set();
  const recentRequests = [...(local.recentRequests || []), ...(remote.recentRequests || [])]
    .filter((r) => {
      // One side holds Date objects, the other ISO strings from JSON.
      const key = `${new Date(r.timestamp).getTime()}|${r.model}|${r.provider}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp))
    .slice(0, 20);
  return {
    activeRequests: [...(local.activeRequests || []), ...(remote.activeRequests || [])],
    recentRequests,
    errorProvider: local.errorProvider || remote.errorProvider || "",
    pending: {
      byModel: addCounts({ ...(local.pending?.byModel || {}) }, remote.pending?.byModel),
      byAccount: addCounts({ ...(local.pending?.byAccount || {}) }, remote.pending?.byAccount),
    },
  };
}
