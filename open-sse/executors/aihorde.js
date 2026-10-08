import { DefaultExecutor } from "./default.js";

const ANON_KEY = "0000000000";

function jsonToSse(data, model) {
  const choice = data?.choices?.[0] || {};
  const message = choice.message || {};
  const base = { id: data?.id || `chatcmpl-horde-${Date.now()}`, object: "chat.completion.chunk", created: data?.created || Math.floor(Date.now()/1000), model: data?.model || model };
  const chunks = [
    { ...base, choices: [{ index: 0, delta: { role: "assistant" }, finish_reason: null }] },
    { ...base, choices: [{ index: 0, delta: { content: message.content || "" }, finish_reason: null }] },
    { ...base, choices: [{ index: 0, delta: {}, finish_reason: choice.finish_reason || "stop" }], usage: data?.usage }
  ];
  return chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join("") + "data: [DONE]\n\n";
}

export class AIHordeExecutor extends DefaultExecutor {
  constructor() {
    super("aihorde");
    this.noAuth = true;
  }

  buildHeaders(credentials = {}, stream = true, ...rest) {
    const token = credentials?.apiKey || credentials?.accessToken;
    return { ...super.buildHeaders({ ...credentials, apiKey: token && token !== "public" ? token : ANON_KEY, accessToken: undefined }, stream, ...rest), Authorization: `Bearer ${token && token !== "public" ? token : ANON_KEY}` };
  }

  transformRequest(model, body) {
    const out = { ...super.transformRequest(model, { ...body }) };
    delete out.tools; delete out.tool_choice; delete out.parallel_tool_calls;
    out.max_tokens = Math.max(16, Number(out.max_tokens || 512));
    if (typeof out.stop === "string") out.stop = [out.stop];
    out.stream = false;
    return out;
  }

  async execute(input) {
    const result = await super.execute({ ...input, stream: false, body: { ...input.body, stream: false } });
    if (!input.stream || !result.response?.ok) return result;
    const data = await result.response.json();
    result.response = new Response(jsonToSse(data, input.model), { status: 200, headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-cache" } });
    return result;
  }
}

export default AIHordeExecutor;
