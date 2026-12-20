import pg from "pg";

// Cross-process "usage was written" signal. Usage rows can be written by any
// TopRouter process (proxy backend, admin backend, model worker, MITM). The
// dashboard stream lives in one of them, so the in-memory emitter alone cannot
// reach it. PostgreSQL NOTIFY is delivered at commit time, so a listener never
// sees a notification for data it cannot yet read.

export const USAGE_NOTIFY_CHANNEL = "toprouter_usage";

const RECONNECT_MIN_MS = 1000;
const RECONNECT_MAX_MS = 15000;

/** Queue a notification on an open transaction (or pool) handle. Delivered on commit. */
export async function queueUsageNotification(db) {
  await db.query("SELECT pg_notify($1, $2)", [USAGE_NOTIFY_CHANNEL, String(process.pid)]);
}

/**
 * Listen for usage writes made by OTHER processes. Notifications from this
 * process are skipped because the in-memory emitter already handled them.
 * Reconnects with backoff; returns a stop function.
 */
export function listenForUsageUpdates(onForeignUpdate) {
  let client = null;
  let stopped = false;
  let retryTimer = null;
  let delay = RECONNECT_MIN_MS;

  const schedule = () => {
    if (stopped || retryTimer) return;
    retryTimer = setTimeout(() => { retryTimer = null; connect(); }, delay);
    retryTimer.unref?.();
    delay = Math.min(delay * 2, RECONNECT_MAX_MS);
  };

  const drop = () => {
    const current = client;
    client = null;
    if (current) {
      current.removeAllListeners();
      current.on("error", () => {});
      current.end().catch(() => {});
    }
    schedule();
  };

  async function connect() {
    if (stopped || client) return;
    const url = process.env.DATABASE_URL;
    if (!url) return;
    const next = new pg.Client({
      connectionString: url,
      application_name: `${process.env.PG_APPLICATION_NAME || "toprouter"}-usage-listener`,
      connectionTimeoutMillis: 5000,
    });
    client = next;
    next.on("error", drop);
    next.on("end", () => { if (client === next) drop(); });
    next.on("notification", (message) => {
      if (message.channel !== USAGE_NOTIFY_CHANNEL) return;
      if (message.payload === String(process.pid)) return;
      try { onForeignUpdate(); } catch (error) { console.error("[usage-notify] handler failed:", error.message); }
    });
    try {
      await next.connect();
      await next.query(`LISTEN ${USAGE_NOTIFY_CHANNEL}`);
      delay = RECONNECT_MIN_MS;
      // Anything written while disconnected is unknown: refresh once.
      try { onForeignUpdate(); } catch { /* ignore */ }
    } catch (error) {
      console.error("[usage-notify] listener unavailable:", error.message);
      if (client === next) drop();
    }
  }

  connect();

  return () => {
    stopped = true;
    clearTimeout(retryTimer);
    retryTimer = null;
    const current = client;
    client = null;
    if (current) {
      current.removeAllListeners();
      current.on("error", () => {});
      current.end().catch(() => {});
    }
  };
}
