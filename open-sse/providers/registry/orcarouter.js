export default {
  id: "orcarouter", priority: 25, alias: "orcarouter", hasFree: true,
  display: { name: "OrcaRouter", icon: "waves", color: "#0EA5E9", textIcon: "OR", website: "https://orcarouter.ai",
    notice: { text: "Recurring free route. orcarouter/free never falls back to paid wallet usage.", apiKeyUrl: "https://www.orcarouter.ai/console" } },
  category: "freeTier", authType: "apikey", authModes: ["apikey"], passthroughModels: true,
  transport: { baseUrl: "https://api.orcarouter.ai/v1/chat/completions", validateUrl: "https://api.orcarouter.ai/v1/models",
    headers: { "HTTP-Referer": "https://toprouter.local", "X-Title": "TopRouter" } },
  modelsFetcher: { url: "https://api.orcarouter.ai/v1/models", type: "orcarouter-free" },
  models: [{ id: "orcarouter/free", name: "OrcaRouter Free Auto" }]
};
