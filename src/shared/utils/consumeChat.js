// Support JSON and SSE, including split UTF-8, a final line without LF and early DONE.
export async function consumeChat(response, append) {
  function accept(data) {
    if (data?.error) throw Error("Model returned an error.");
    const choice = data?.choices?.[0];
    const value = choice?.delta?.content ?? choice?.message?.content ?? choice?.text ?? data?.output_text ?? data?.text;
    if (typeof value === "string") append(value);
    else if (Array.isArray(value)) for (const part of value) if (typeof part?.text === "string") append(part.text);
    return !!choice?.finish_reason;
  }
  if (response.headers.get("content-type")?.includes("application/json")) {
    accept(await response.json());
    return;
  }
  const reader = response.body?.getReader();
  if (!reader) throw Error("Missing chat response.");
  const decoder = new TextDecoder();
  let buffer = "", finished = false;
  try {
    while (true) {
      const {value,done} = await reader.read();
      buffer += decoder.decode(value,{stream:!done});
      const rows = buffer.split(/\r?\n/);
      buffer = done ? "" : rows.pop();
      for (const line of rows) {
        if (!line.startsWith("data:")) continue;
        const payload = line.slice(5).trim();
        if (payload === "[DONE]") return;
        if (payload) finished = accept(JSON.parse(payload)) || finished;
      }
      if (done) break;
    }
    if (!finished) throw Error("Response interrupted before completion.");
  } finally {
    await reader.cancel().catch(()=>{});
    reader.releaseLock();
  }
}
