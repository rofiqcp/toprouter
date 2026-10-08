export default {
  id: "aion",
  priority: 21,
  hasFree: true,
  alias: "aion",
  display: {
    name: "Aion Labs",
    icon: "bolt",
    color: "#0EA5E9",
    textIcon: "AI",
    website: "https://aionlabs.ai",
    notice: {
      text: "Free plan: 20K tokens/day, 15 RPM, no card. Public /v1/models catalog is imported automatically.",
      apiKeyUrl: "https://aionlabs.ai",
    },
  },
  category: "freeTier",
  authType: "apikey",
  authModes: ["apikey"],
  passthroughModels: true,
  transport: {
    baseUrl: "https://api.aionlabs.ai/v1/chat/completions",
    validateUrl: "https://api.aionlabs.ai/v1/models",
  },
  modelsFetcher: { url: "https://api.aionlabs.ai/v1/models", type: "openai-all" },
  models: [
    { id: "aion-labs/aion-3.5", name: "Aion 3.5", contextLength: 131072 },
    { id: "aion-labs/aion-3.5-mini", name: "Aion 3.5 Mini", contextLength: 131072 },
    { id: "aion-labs/aion-3.0", name: "Aion 3.0", contextLength: 131072 },
    { id: "aion-labs/aion-3.0-mini", name: "Aion 3.0 Mini", contextLength: 131072 },
    { id: "aion-labs/aion-2.0", name: "Aion 2.0", contextLength: 131072 },
    { id: "aion-labs/aion-rp-llama-3.1-8b", name: "Aion RP Llama 3.1 8B", contextLength: 32768 },
  ],
};
