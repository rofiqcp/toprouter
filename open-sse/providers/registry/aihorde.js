export default {
  id: "aihorde", priority: 90, alias: "aihorde", hasFree: true, noAuth: true,
  display: { name: "AI Horde", icon: "groups", color: "#A855F7", textIcon: "AH", website: "https://aihorde.net",
    notice: { text: "Free community compute. Anonymous mode works automatically; add your AI Horde key for higher queue priority.", apiKeyUrl: "https://aihorde.net/register" } },
  category: "freeTier", authType: "apikey", authModes: ["apikey"], passthroughModels: true,
  transport: { baseUrl: "https://oai.aihorde.net/v1/chat/completions", validateUrl: "https://oai.aihorde.net/v1/models",
    noAuth: true, executor: "aihorde", timeoutMs: 120000 },
  modelsFetcher: { url: "https://oai.aihorde.net/v1/models", type: "openai-all" },
  models: [
    { id: "aphrodite/TheDrummer/Cydonia-24B-v4.3", name: "Cydonia 24B (AI Horde)" },
    { id: "aphrodite/TheDrummer/Skyfall-31B-v4.2", name: "Skyfall 31B (AI Horde)" },
    { id: "google/gemma-4-31b", name: "Gemma 4 31B (AI Horde)" }
  ]
};
