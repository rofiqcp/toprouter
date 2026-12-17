import test from "node:test";
import assert from "node:assert/strict";
import { handleComboChat, handleFusionChat } from "../../open-sse/services/combo.js";

const log = { info() {}, warn() {} };
const settings = { enabled: false };
const allowed = ["ag/gemini-3.5-flash-extra-low", "ag/gemini-3-flash-agent"];

test("Combo retries only configured members and returns an error on exhaustion", async () => {
  const attempted = [];
  const result = await handleComboChat({
    body: { messages: [{ role: "user", content: "hello" }] },
    models: allowed,
    comboName: "STRICT-COMBO-TEST",
    comboStrategy: "fallback",
    cooldownPolicy: settings,
    handleSingleModel: async (_body, model) => {
      attempted.push(model);
      return new Response(JSON.stringify({ error: { message: "rate limit" } }), {
        status: 429, headers: { "Content-Type": "application/json" },
      });
    },
    log,
  });
  assert.deepEqual(attempted, allowed);
  assert.equal(result.ok, false);
  assert.ok([429, 503].includes(result.status));
  assert.equal(attempted.includes("xai/grok-4-fast-reasoning"), false);
});

test("Combo can succeed using another configured member but no others", async () => {
  const attempted = [];
  const result = await handleComboChat({
    body: { messages: [{ role: "user", content: "hello" }] },
    models: allowed,
    comboName: "STRICT-COMBO-TEST-2",
    comboStrategy: "fallback",
    cooldownPolicy: settings,
    handleSingleModel: async (_body, model) => {
      attempted.push(model);
      return new Response(JSON.stringify(model === allowed[0]
        ? { error: { message: "rate limit" } }
        : { message: "approved" }), {
        status: model === allowed[0] ? 429 : 200,
        headers: { "Content-Type": "application/json" },
      });
    },
    log,
  });
  assert.equal(result.status, 200);
  assert.deepEqual(attempted, allowed);
});

test("Fusion fails closed if judge is outside the configured Combo", async () => {
  const attempted = [];
  const result = await handleFusionChat({
    body: { messages: [{ role: "user", content: "hello" }] },
    models: allowed,
    judgeModel: "xai/grok-4-fast-reasoning",
    comboName: "STRICT-FUSION-TEST",
    cooldownPolicy: settings,
    handleSingleModel: async (_body, model) => {
      attempted.push(model);
      return new Response("unexpected", { status: 200 });
    },
    log,
  });
  assert.equal(result.status, 400);
  assert.match((await result.json()).error.message, /not a member/i);
  assert.deepEqual(attempted, []);
});
