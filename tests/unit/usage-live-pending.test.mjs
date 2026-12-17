import assert from "node:assert/strict";
import test from "node:test";
import { trackPendingRequest } from "../../src/lib/db/repos/usageRepo.js";

test("concurrent requests share one model without dropping the remaining pending call", () => {
  const model = "smoke-concurrent";
  const provider = "nvidia-nim";
  const connection = "concurrency-test";
  const key = model + " (" + provider + ")";
  const timerKey = connection + "|" + key;
  trackPendingRequest(model, provider, connection, true);
  trackPendingRequest(model, provider, connection, true);
  assert.equal(global._pendingRequests.byModel[key], 2);
  assert.equal(global._pendingRequests.byAccount[connection][key], 2);
  assert.equal(global._pendingTimers[timerKey].length, 2);

  trackPendingRequest(model, provider, connection, false);
  assert.equal(global._pendingRequests.byModel[key], 1);
  assert.equal(global._pendingTimers[timerKey].length, 1);

  trackPendingRequest(model, provider, connection, false);
  assert.equal(global._pendingRequests.byModel[key], undefined);
  assert.equal(global._pendingRequests.byAccount[connection], undefined);
  assert.equal(global._pendingTimers[timerKey], undefined);

  trackPendingRequest(model, provider, connection, false);
  assert.equal(global._pendingRequests.byModel[key], undefined);
});

test("providers without a connection id still appear in pending topology", () => {
  const model = "smoke-free";
  const provider = "opencode";
  const key = model + " (" + provider + ")";
  const pseudoConnection = "direct:" + provider;
  trackPendingRequest(model, provider, null, true);
  assert.equal(global._pendingRequests.byAccount[pseudoConnection][key], 1);
  trackPendingRequest(model, provider, null, false);
  assert.equal(global._pendingRequests.byAccount[pseudoConnection], undefined);
});
