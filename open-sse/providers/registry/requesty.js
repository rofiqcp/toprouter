export default {
  id: "requesty", priority: 35, alias: "requesty", hasFree: true,
  display: { name: "Requesty", icon: "route", color: "#7C3AED", textIcon: "RQ", website: "https://requesty.ai",
    notice: { text: "Free plan: 200 requests/day on eligible free models. No credit card required.", apiKeyUrl: "https://app.requesty.ai/api-keys" } },
  category: "freeTier", authType: "apikey", authModes: ["apikey"], passthroughModels: true,
  transport: { baseUrl: "https://router.requesty.ai/v1/chat/completions", validateUrl: "https://router.requesty.ai/v1/models" },
  modelsFetcher: { url: "https://router.requesty.ai/v1/models", type: "requesty-free" },
  models: [
    { id: "mistral/leanstral-1-5", name: "Leanstral 1.5 (Free)" },
    { id: "poolside/laguna-m.1", name: "Laguna M.1 (Free)" },
    { id: "poolside/laguna-xs.2", name: "Laguna XS.2 (Free)" },
    { id: "nvidia/nemotron-3-super-120b-a12b", name: "Nemotron 3 Super 120B (Free)" },
    { id: "nvidia/nemotron-3-nano-30b-a3b", name: "Nemotron 3 Nano 30B (Free)" },
    { id: "google/gemma-4-31b-it", name: "Gemma 4 31B IT (Free)" }
  ]
};
