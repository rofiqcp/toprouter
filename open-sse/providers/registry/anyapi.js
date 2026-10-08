export default {
  id: "anyapi", priority: 40, alias: "anyapi", hasFree: true,
  display: { name: "AnyAPI", icon: "api", color: "#6366F1", textIcon: "AA", website: "https://anyapi.ai",
    notice: { text: "Free plan: up to 100K tokens/day on eligible free/basic models. No card required.", apiKeyUrl: "https://anyapi.ai/" } },
  category: "freeTier", authType: "apikey", authModes: ["apikey"], passthroughModels: true,
  transport: { baseUrl: "https://api.anyapi.ai/v1/chat/completions", validateUrl: "https://api.anyapi.ai/v1/models" },
  models: [
    { id: "meta-llama/llama-3.3-70b-instruct:free", name: "Llama 3.3 70B (Free)" },
    { id: "qwen/qwen3-coder:free", name: "Qwen3 Coder (Free)" },
    { id: "nvidia/nemotron-3-ultra-550b-a55b:free", name: "Nemotron 3 Ultra (Free)" },
    { id: "google/gemma-4-26b-a4b-it:free", name: "Gemma 4 26B (Free)" }
  ]
};
