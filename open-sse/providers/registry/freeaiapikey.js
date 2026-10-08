export default {
  id: "freeaiapikey",
  priority: 80,
  hasFree: true,
  alias: "faik",
  display: {
    name: "FreeAIAPIKey",
    icon: "vpn_key",
    color: "#10B981",
    textIcon: "FK",
    website: "https://freeaiapikey.com",
    notice: {
      text: "Integrated but upstream is currently degraded: the API subdomain presented an expired TLS certificate during the 2026-09-25 audit and the legacy root endpoint returned HTTP 410. Keep disabled until their TLS/API is healthy.",
      apiKeyUrl: "https://freeaiapikey.com",
    },
  },
  category: "freeTier",
  authType: "apikey",
  authModes: ["apikey"],
  passthroughModels: true,
  transport: {
    baseUrl: "https://api.freeaiapikey.com/v1/chat/completions",
    validateUrl: "https://api.freeaiapikey.com/v1/models",
  },
  models: [
    { id: "openai/gpt-5", name: "GPT-5", contextLength: 400000 },
    { id: "openai/gpt-4o", name: "GPT-4o" },
    { id: "openai/gpt-5.2-codex", name: "GPT-5.2 Codex" },
    { id: "anthropic/claude-opus-4.6", name: "Claude Opus 4.6", contextLength: 1000000 },
    { id: "anthropic/claude-sonnet-4.6", name: "Claude Sonnet 4.6", contextLength: 1000000 },
    { id: "Alibaba/qwen3.5", name: "Qwen 3.5", contextLength: 128000 },
    { id: "Alibaba/qwen3-vl:235b", name: "Qwen 3 VL 235B", contextLength: 128000 },
  ],
};
