import { it, expect } from "vitest";
import { consumeChat } from "../../src/shared/utils/consumeChat";
function stream(data) {
  return new Response(new ReadableStream({start(c) {
    for (const byte of new TextEncoder().encode(data)) c.enqueue(Uint8Array.of(byte));
    c.close();
  }}),{headers:{"Content-Type":"text/event-stream"}});
}
const delta='data: {"choices":[{"delta":{"content":"Halo 🎓"}}]}';
it("handles UTF8 split across chunks and DONE without a newline",async()=>{
  let text="";
  await consumeChat(stream(delta+"\r\n\r\ndata: [DONE]"),s=>text+=s);
  expect(text).toBe("Halo 🎓");
});
it("accepts a final complete event without a trailing newline",async()=>{
  let text="";
  await consumeChat(stream(delta+'\n\ndata: {"choices":[{"delta":{"content":"!"},"finish_reason":"stop"}]}'),s=>text+=s);
  expect(text).toBe("Halo 🎓!");
});
it("rejects truncated responses and reports stream errors",async()=>{
  await expect(consumeChat(stream(delta),()=>{})).rejects.toThrow(/interrupted/);
  await expect(consumeChat(stream('data: {"error":{"message":"fail"}}'),()=>{})).rejects.toThrow(/error/);
});
it("accepts JSON when a provider does not stream",async()=>{
  let text="";
  await consumeChat(Response.json({choices:[{message:{content:"Hello"}}]}),s=>text+=s);
  expect(text).toBe("Hello");
});
