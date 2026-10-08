export default {
  id: "arcee-ai",
  priority: 53,
  hasFree: true,
  alias: "arcee",
  display: {
    name: "Arcee AI",
    icon: "neurology",
    color: "#7C2D12",
    textIcon: "AR",
    website: "https://arcee.ai",
    notice: {
      text: "Free inference is available through eligible Arcee/Trinity programs; access may require approval. OpenAI-compatible API.",
      apiKeyUrl: "https://app.arcee.ai",
    },
  },
  category: "freeTier",
  authType: "apikey",
  authModes: ["apikey"],
  passthroughModels: true,
  transport: {
    baseUrl: "https://api.arcee.ai/api/v1/chat/completions",
    validateUrl: "https://api.arcee.ai/api/v1/models",
  },
  models: [
    { id: "arcee-ai/trinity-large-preview:free", name: "Arcee Trinity Large Preview (Free)" },
  ],
};
