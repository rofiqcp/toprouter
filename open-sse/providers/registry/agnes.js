export default {
  id: "agnes",
  priority: 19,
  hasFree: true,
  alias: "agnes",
  display: {
    name: "Agnes AI",
    icon: "auto_awesome",
    color: "#7C3AED",
    textIcon: "AG",
    website: "https://agnes-ai.com",
    notice: {
      text: "Official free/default API access for Agnes Flash models. Generate a key in Agnes AI and import the live /v1/models catalog.",
      apiKeyUrl: "https://agnes-ai.com",
    },
  },
  category: "freeTier",
  authType: "apikey",
  authModes: ["apikey"],
  passthroughModels: true,
  transport: {
    baseUrl: "https://apihub.agnes-ai.com/v1/chat/completions",
    validateUrl: "https://apihub.agnes-ai.com/v1/models",
  },
  models: [
    { id: "agnes-2.0-flash", name: "Agnes 2.0 Flash", contextLength: 262144, maxOutputTokens: 65536, supportsReasoning: true, supportsVision: true },
    { id: "agnes-2.5-flash", name: "Agnes 2.5 Flash", contextLength: 524288, maxOutputTokens: 65536, supportsReasoning: true, supportsVision: true, interleavedField: "reasoning_content" },
    { id: "agnes-3.0-flash", name: "Agnes 3.0 Flash", contextLength: 524288, maxOutputTokens: 65536, supportsReasoning: true, supportsVision: true, interleavedField: "reasoning_content" },
  ],
};
