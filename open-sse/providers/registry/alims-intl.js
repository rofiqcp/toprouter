// Model Studio Intl — standard DashScope API keys (sk-...), NOT Coding Plan keys.
// Sibling of alicode-intl (Coding Plan) and alibaba-media (Wan/Qwen image & video).
export default {
  id: "alims-intl",
  priority: 11,
  alias: "alims-intl",
  aliases: ["alibaba-intl", "dashscope-intl", "qwen-omni"],
  credentialFallback: ["alibaba-media", "alibaba-intl"],
  display: {
    name: "Alibaba Studio",
    icon: "cloud",
    color: "#FF6A00",
    textIcon: "ALi",
    website: "https://modelstudio.console.alibabacloud.com",
    notice: {
      apiKeyUrl: "https://modelstudio.console.alibabacloud.com/?apiKey=1",
    },
  },
  category: "apikey",
  authType: "apikey",
  serviceKinds: ["llm", "stt"],
  transport: {
    baseUrl: "https://dashscope-intl.aliyuncs.com/compatible-mode/v1/chat/completions",
    headers: {},
    quirks: { preserveCacheControl: true },
  },
  sttConfig: {
    baseUrl: "https://dashscope-intl.aliyuncs.com/compatible-mode/v1/chat/completions",
    authType: "apikey",
    authHeader: "bearer",
    format: "qwen-omni-stt",
  },
  models: [
    { id: "qwen3.8-max", name: "Qwen3.8 Max" },
    { id: "qwen3.8-flash", name: "Qwen3.8 Flash" },
    { id: "qwen3.8-omni-flash", name: "Qwen3.8 Omni Flash" },
    { id: "qwen3.5-omni-flash", name: "Qwen3.5 Omni Flash" },
    { id: "qwen3.5-omni-plus", name: "Qwen3.5 Omni Plus" },
    { id: "qwen3.5-plus", name: "Qwen3.5 Plus" },
    { id: "kimi-k2.5", name: "Kimi K2.5" },
    { id: "glm-5", name: "GLM 5" },
    { id: "MiniMax-M2.5", name: "MiniMax M2.5" },
    { id: "qwen3-coder-next", name: "Qwen3 Coder Next" },
    { id: "qwen3-coder-plus", name: "Qwen3 Coder Plus" },
    { id: "glm-4.7", name: "GLM 4.7" },
    // STT models (Qwen Code omni_transcribe_audio + Qwen3 ASR Flash)
    { id: "qwen3.8-omni-flash", name: "Qwen3.8 Omni Flash", params: ["language", "prompt", "response_format"], kind: "stt", transport: "qwen-omni-stt" },
    { id: "qwen3.5-omni-flash", name: "Qwen3.5 Omni Flash", params: ["language", "prompt", "response_format"], kind: "stt", transport: "qwen-omni-stt" },
    { id: "qwen3.5-omni-plus", name: "Qwen3.5 Omni Plus", params: ["language", "prompt", "response_format"], kind: "stt", transport: "qwen-omni-stt" },
    { id: "qwen3-asr-flash", name: "Qwen3 ASR Flash", params: ["language", "prompt", "response_format"], kind: "stt", transport: "qwen-asr-stt" },
  ],
};
