import assert from "node:assert/strict";
import test from "node:test";
import { trackPendingRequest } from "../../src/lib/db/repos/usageRepo.js";

test("concurrent requests share one model without dropping the remaining pending call", () => {
  const model = "smoke-concurrent";
  const provider = "nvidia-nim";
  const connection = "concurrency-test";
  const key = model + " (" + provider + ")";
  // v0.6.3 tracker: start returns a per-request handle; legacy stop still closes one request.
  const first = trackPendingRequest(model, provider, connection, true);
  trackPendingRequest(model, provider, connection, true);
  assert.equal(typeof first?.finish, "function");
  assert.equal(global._pendingRequests.byModel[key], 2);
  assert.equal(global._pendingRequests.byAccount[connection][key], 2);

  first.finish();
  assert.equal(global._pendingRequests.byModel[key], 1);
  first.finish(); // idempotent: a handle closes its own request only once
  assert.equal(global._pendingRequests.byModel[key], 1);

  trackPendingRequest(model, provider, connection, false);
  assert.equal(global._pendingRequests.byModel[key], undefined);
  assert.equal(global._pendingRequests.byAccount[connection], undefined);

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
