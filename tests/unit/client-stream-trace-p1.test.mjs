import test from "node:test";
import assert from "node:assert/strict";
import { captureOutgoingSSE, newClientSSECapture } from "../../src/lib/observability/clientStream.js";

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function makeSource(chunks) {
  let index = 0;
  return new ReadableStream({
    pull(controller) {
      if (index >= chunks.length) { controller.close(); return; }
      controller.enqueue(chunks[index++]);
    },
  });
}

test("downstream capture keeps exact translated SSE bytes and finalizes once", async () => {
  const original = encoder.encode('event: message\ndata: {"tool_calls":[{"id":"123"}]}\n\ndata: [DONE]\n\n');
  const chunks = [original.slice(0, 8), original.slice(8, 30), original.slice(30)];
  const capture = newClientSSECapture();
  let finalized = 0;
  const stream = captureOutgoingSSE(makeSource(chunks), {
    capture, startedAt: Date.now(),
    onComplete: () => { finalized++; },
  });
  const result = [];
  const reader = stream.getReader();
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    result.push(value);
  }
  const combined = new Uint8Array(result.reduce((sum, x) => sum + x.byteLength, 0));
  let offset = 0;
  for (const part of result) { combined.set(part, offset); offset += part.length; }
  assert.deepEqual(combined, original);
  assert.equal(capture.preview, decoder.decode(original));
  assert.equal(capture.bytes, original.byteLength);
  assert.equal(capture.chunks, 3);
  assert.equal(capture.events.message, 1);
  assert.equal(capture.toolCallFrames, 1);
  assert.equal(capture.completed, true);
  assert.equal(capture.aborted, false);
  assert.equal(finalized, 1);
});

test("SSE preview truncates without affecting client bytes", async () => {
  const original = encoder.encode("data: " + "x".repeat(100) + "\n\n");
  const capture = newClientSSECapture();
  const reader = captureOutgoingSSE(makeSource([original]), { capture, maxChars: 20 }).getReader();
  assert.deepEqual((await reader.read()).value, original);
  assert.equal((await reader.read()).done, true);
  assert.equal(capture.preview.length, 20);
  assert.equal(capture.truncated, true);
  assert.equal(capture.bytes, original.length);
});

test("client cancellation cannot mark stream as completed", async () => {
  const capture = newClientSSECapture();
  let ok = 0, canceled = 0;
  const stream = captureOutgoingSSE(makeSource([encoder.encode("data: a\n\n")]),
    { capture, onComplete: () => ok++, onCancel: () => canceled++ });
  const reader = stream.getReader();
  await reader.read();
  await reader.cancel();
  assert.equal(capture.aborted, true);
  assert.equal(capture.completed, false);
  assert.equal(ok, 0);
  assert.equal(canceled, 1);
});

test("non-observability streams stay untouched", () => {
  const source = makeSource([]);
  assert.equal(captureOutgoingSSE(source, { capture: null }), source);
});
