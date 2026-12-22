import { describe, it, expect, vi, beforeEach } from "vitest";

const saveRequestDetail = vi.fn(async () => {});
vi.mock("@/lib/usageDb.js", () => ({ saveRequestDetail, saveRequestUsage: vi.fn(async () => {}), appendRequestLog: vi.fn(async () => {}), trackPendingRequest: vi.fn() }));

const { handleStreamingResponse } = await import("../../open-sse/handlers/chatCore/streamingHandler.js");
const { createStreamController } = await import("../../open-sse/utils/streamHandler.js");
const { FORMATS } = await import("../../open-sse/translator/formats.js");

const start = async ({ signal } = {}) => {
  const providerResponse = new Response(new ReadableStream({ start() {} }), { headers: { "content-type": "text/event-stream" } });
  const terminal = { status: "pending" };
  const streamController = createStreamController({ provider: "p", model: "m", signal });
  const result = await handleStreamingResponse({
    providerResponse, provider: "p", model: "m", sourceFormat: FORMATS.OPENAI, targetFormat: FORMATS.OPENAI,
    body: { messages: [] }, stream: true, requestStartTime: Date.now(), connectionId: "c",
    streamController, streamDetailId: "d1", traceContext: { streamTerminalState: terminal },
  });
  return { result, terminal, streamController };
};
const finals = () => saveRequestDetail.mock.calls.map(([detail]) => detail).filter((d) => d.status !== "pending");

describe("client disconnect while streaming", () => {
  beforeEach(() => saveRequestDetail.mockClear());

  it("closes the pending record when the client cancels the body", async () => {
    const { result, terminal } = await start();
    await result.response.body.cancel();
    expect(terminal.status).toBe("error");
    expect(finals()).toHaveLength(1);
    expect(finals()[0]).toMatchObject({ id: "d1", status: "error", response: { status: 499, error: "Client disconnected" } });
  });

  it("closes it when the request signal aborts", async () => {
    const abort = new AbortController();
    await start({ signal: abort.signal });
    abort.abort();
    expect(finals()).toHaveLength(1);
    expect(finals()[0].response.status).toBe(499);
  });

  it("closes it when the client was already gone", async () => {
    await start({ signal: AbortSignal.abort() });
    expect(finals()).toHaveLength(1);
  });

  it("does not overwrite a completed stream", async () => {
    const { result, terminal } = await start();
    terminal.status = "success";
    await result.response.body.cancel();
    expect(finals()).toHaveLength(0);
  });
});
