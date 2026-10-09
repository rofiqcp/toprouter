import test from "node:test";
import assert from "node:assert/strict";
import { createTraceTimeline, markTrace } from "../../src/lib/observability/timeline.js";
import { captureOutgoingSSE, newClientSSECapture } from "../../src/lib/observability/clientStream.js";

test("timeline preserves chronological stage durations and HTTP metadata", () => {
  const times = [105, 114, 148, 170, 225];
  const timeline = createTraceTimeline(100, () => times.shift());
  for (const key of ["received","normalized","translated","upstream_dispatch","upstream_headers"]) {
    timeline.mark(key, key === "upstream_headers" ? 200 : null);
  }
  assert.deepEqual(timeline.events.map(x => x.afterMs), [5,14,48,70,125]);
  assert.deepEqual(timeline.events.map(x => x.sincePreviousMs), [5,9,34,22,55]);
  assert.equal(timeline.events.at(-1).status, 200);
  assert.equal(timeline.events[0].at, new Date(105).toISOString());
});

test("timeline clamps clock regressions, rejects unsafe event keys and bounds events", () => {
  const clock = [1000, 990, 1050, 1060, 1100];
  const timeline = createTraceTimeline(1000, () => clock.shift(), 3);
  assert.equal(timeline.mark("received").afterMs, 0);
  assert.equal(timeline.mark("normalized").afterMs, 0);
  assert.equal(timeline.mark("refresh_failed", 401).afterMs, 50);
  assert.equal(timeline.mark("extra"), null);
  assert.equal(timeline.dropped, 1);
  assert.equal(timeline.mark("authorization=private"), null);
  assert.equal(timeline.events.length, 3);
  assert.equal(markTrace({ timeline: { mark: () => { throw Error("no"); } } }, "safe"), null);
  assert.equal(markTrace(null, "safe"), null);
});

test("outgoing SSE first-byte marker fires once and keeps wire bytes byte-for-byte", async () => {
  const original = ["data: hello\\n\\n", "event: message\\ndata: world\\n\\n"];
  const chunks = original.map(x => new TextEncoder().encode(x));
  let counter = 0;
  let completed = 0;
  const capture = newClientSSECapture();
  const readable = new ReadableStream({
    start(controller) { for (const chunk of chunks) controller.enqueue(chunk);controller.close(); },
  });
  const stream = captureOutgoingSSE(readable, {
    capture,
    onFirstByte: () => counter++,
    onComplete: () => completed++,
  });
  const output = await new Response(stream).text();
  assert.equal(output, original.join(""));
  assert.equal(counter, 1);
  assert.equal(completed, 1);
  assert.equal(capture.chunks, 2);
  assert.equal(capture.completed, true);
});
