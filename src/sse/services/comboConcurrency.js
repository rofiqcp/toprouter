/**
 * Bounded per-combo admission queue; legacy VIOLA defaults remain compatible.
 * The TopRouter backend runs as one PM2 process, so this limit is shared by
 * all VIOLA requests handled by that process. The slot remains held until the
 * response body finishes (or the client cancels), not merely until headers.
 */
const TARGET_COMBO = "VIOLA-GENERATE";
const MAX_ACTIVE = readBoundedInt(process.env.TOPROUTER_VIOLA_GENERATE_CONCURRENCY, 2, 1, 8);
const MAX_WAITING = readBoundedInt(process.env.TOPROUTER_VIOLA_GENERATE_MAX_QUEUE, 20, 1, 200);
const QUEUE_TIMEOUT_MS = readBoundedInt(process.env.TOPROUTER_VIOLA_GENERATE_QUEUE_TIMEOUT_MS, 60_000, 1_000, 600_000);
const states = new Map();

function readBoundedInt(value, fallback, min, max) {
  const n = Number.parseInt(value, 10);
  return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback;
}

function getState(comboName, policy) {
  let state = states.get(comboName);
  if (!state) {
    state = { comboName, active: 0, queue: [], policy };
    states.set(comboName, state);
  }
  return state;
}

function abortError() {
  const error = new Error("Request aborted while waiting for Combo capacity");
  error.name = "AbortError";
  return error;
}

function cleanupWaiter(state, waiter) {
  if (waiter.timer) clearTimeout(waiter.timer);
  if (waiter.signal && waiter.onAbort) {
    waiter.signal.removeEventListener("abort", waiter.onAbort);
  }
  const index = state.queue.indexOf(waiter);
  if (index >= 0) state.queue.splice(index, 1);
}

function makeRelease(state) {
  let released = false;
  return () => {
    if (released) return;
    released = true;
    while (state.queue.length > 0) {
      const waiter = state.queue.shift();
      cleanupWaiter(state, waiter);
      if (waiter.signal?.aborted) {
        waiter.reject(abortError());
        continue;
      }
      // Transfer the occupied slot directly; active count stays unchanged.
      waiter.resolve(makeRelease(state));
      return;
    }
    state.active = Math.max(0, state.active - 1);
    if (state.active === 0 && state.queue.length === 0) states.delete(state.comboName);
  };
}

function acquire(state, signal) {
  if (signal?.aborted) return Promise.reject(abortError());
  if (state.active < state.policy.maxActive) {
    state.active += 1;
    return Promise.resolve(makeRelease(state));
  }
  if (state.queue.length >= state.policy.maxWaiting) {
    const error = new Error("Combo queue is full");
    error.code = "combo_queue_full";
    return Promise.reject(error);
  }

  return new Promise((resolve, reject) => {
    const waiter = {
      resolve,
      reject,
      signal,
      enqueuedAt: Date.now(),
      timer: null,
      onAbort: null,
    };
    const rejectWaiter = (error) => {
      cleanupWaiter(state, waiter);
      reject(error);
    };
    waiter.onAbort = () => rejectWaiter(abortError());
    waiter.timer = setTimeout(() => {
      const error = new Error("Timed out waiting for Combo capacity");
      error.code = "combo_queue_timeout";
      rejectWaiter(error);
    }, state.policy.timeoutMs);
    state.queue.push(waiter);
    signal?.addEventListener("abort", waiter.onAbort, { once: true });
    if (signal?.aborted) waiter.onAbort();
  });
}

function releaseWhenBodyFinishes(response, release, log, waitedMs, requestId, comboName, signal) {
  let finished = false;
  let onAbort;
  const finish = () => {
    if (finished) return;
    finished = true;
    if (onAbort) signal?.removeEventListener("abort", onAbort);
    release();
    log?.info?.("COMBO_QUEUE", `${comboName} slot released | request_id=${requestId || "unknown"} | queue_wait_ms=${waitedMs}`);
  };

  if (!response?.body) {
    finish();
    return response;
  }

  const reader = response.body.getReader();
  onAbort = () => {
    finish();
    Promise.resolve(reader.cancel(signal?.reason)).catch(() => {});
  };
  signal?.addEventListener("abort", onAbort, { once: true });
  if (signal?.aborted) onAbort();
  const body = new ReadableStream({
    async pull(controller) {
      try {
        const { done, value } = await reader.read();
        if (done) {
          controller.close();
          finish();
        } else {
          controller.enqueue(value);
        }
      } catch (error) {
        controller.error(error);
        finish();
      }
    },
    async cancel(reason) {
      try {
        finish();
        await reader.cancel(reason);
      } catch {
        // Cancellation still releases the queue slot.
      } finally {
        finish();
      }
    },
  });

  return new Response(body, {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
  });
}

/** Run a response-producing callback under the shared generation Combo limit. */
export async function withComboConcurrency({ comboName, signal, log, requestId = null, run, policy }) {
  const legacy = comboName === TARGET_COMBO;
  if (!legacy && policy?.enabled !== true) return run(signal);
  const limits = {
    maxActive: readBoundedInt(policy?.maxActive, legacy ? MAX_ACTIVE : 2, 1, 64),
    maxWaiting: readBoundedInt(policy?.maxWaiting, legacy ? MAX_WAITING : 20, 1, 200),
    timeoutMs: readBoundedInt(policy?.timeoutMs, legacy ? QUEUE_TIMEOUT_MS : 60_000, 1_000, 600_000),
  };
  if (process.env.TOPROUTER_DISTRIBUTED_CONCURRENCY_ENABLED === "true") {
    const { withDistributedCombo } = await import("./distributedCombo.js");
    return withDistributedCombo({comboName,limits,signal,run});
  }
  const state = getState(comboName, limits);
  const queuedAt = Date.now();
  let release;
  try {
    release = await acquire(state, signal);
  } catch (error) {
    if (error?.name === "AbortError") throw error;
    const status = 503;
    const message = error?.code === "combo_queue_full"
      ? "Generate AI sedang penuh. Tunggu sebentar lalu coba lagi."
      : "Antrean Generate AI terlalu lama. Coba lagi sebentar lagi.";
    log?.warn?.("COMBO_QUEUE", `${comboName} request not admitted | request_id=${requestId || "unknown"} | reason=${error?.code || "unknown"} | active=${state.active}/${state.policy.maxActive} | waiting=${state.queue.length}`);
    return new Response(JSON.stringify({ error: { message, code: error?.code || "combo_queue_unavailable" } }), {
      status,
      headers: {
        "Content-Type": "application/json",
        "Retry-After": "10",
        "X-TopRouter-Queue": comboName,
      },
    });
  }

  const waitedMs = Date.now() - queuedAt;
  log?.info?.("COMBO_QUEUE", `${comboName} slot acquired | request_id=${requestId || "unknown"} | active=${state.active}/${state.policy.maxActive} | waiting=${state.queue.length} | queue_wait_ms=${waitedMs}`);
  try {
    const response = await run(signal);
    return releaseWhenBodyFinishes(response, release, log, waitedMs, requestId, comboName, signal);
  } catch (error) {
    release();
    throw error;
  }
}

export const withViolaGenerateConcurrency = withComboConcurrency;

export const __comboConcurrencyTestConfig = Object.freeze({
  targetCombo: TARGET_COMBO,
  maxActive: MAX_ACTIVE,
  maxWaiting: MAX_WAITING,
});
