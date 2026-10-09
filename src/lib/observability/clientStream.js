/**
 * P1: passive bounded view of bytes emitted AFTER upstream-to-client translation.
 * Never tee, log, mutate or persist the raw stream from this module.
 */
export function captureOutgoingSSE(source, { capture, startedAt = Date.now(), maxChars = 16000,
  onComplete, onCancel, onFirstByte } = {}) {
  if (!source || !capture) return source;
  const reader = source.getReader();
  const decoder = new TextDecoder();
  let lineBuffer = "";
  let ended = false;
  const feed = (value) => {
    const bytes = value?.byteLength || 0;
    capture.bytes += bytes;
    capture.chunks++;
    const now = Date.now();
    if (capture.firstByteMs == null) {
      capture.firstByteMs = now - startedAt;
      try { onFirstByte?.(capture); } catch { /* telemetry must not affect streamed bytes */ }
    }
    capture.lastByteMs = now - startedAt;
    const text = decoder.decode(value, { stream: true });
    const room = Math.max(0, maxChars - capture.preview.length);
    if (room) capture.preview += text.slice(0, room);
    if (text.length > room) capture.truncated = true;
    // Count frames and tool-call markers without storing a second copy of the body.
    const joined = lineBuffer + text;
    const lines = joined.split("\n");
    lineBuffer = lines.pop()?.slice(-4096) || "";
    for (const line of lines) {
      if (!line.trim()) { capture.frameCount++; continue; }
      const match = line.match(/^event:\s*([\w.-]{1,80})/);
      if (match) {
        capture.events[match[1]] = (capture.events[match[1]] || 0) + 1;
      }
      if (line.includes('"tool_calls"') || line.includes('"tool_call"') ||
          line.includes('"function_call"')) capture.toolCallFrames++;
    }
  };
  return new ReadableStream({
    async pull(controller) {
      try {
        const { done, value } = await reader.read();
        if (done) {
          if (!ended) {
            ended = true;
            capture.completed = true;
            capture.totalMs = Date.now() - startedAt;
            try { onComplete?.(capture); } catch { /* diagnostics must not interrupt output */ }
          }
          controller.close();
          return;
        }
        feed(value);
        controller.enqueue(value);
      } catch (error) {
        capture.aborted = true;
        capture.totalMs = Date.now() - startedAt;
        try { onCancel?.("read_error"); } catch { /* best effort */ }
        controller.error(error);
      }
    },
    async cancel(reason) {
      if (ended) return;
      ended = true;
      capture.aborted = true;
      capture.totalMs = Date.now() - startedAt;
      try { onCancel?.(reason); } catch { /* best effort */ }
      try { await reader.cancel(reason); } catch { /* downstream already closed */ }
    },
  });
}

export function newClientSSECapture() {
  return { type: "translated client SSE", preview: "", bytes: 0, chunks: 0,
    frameCount: 0, toolCallFrames: 0, events: {},
    firstByteMs: null, lastByteMs: null, totalMs: null,
    truncated: false, completed: false, aborted: false };
}
