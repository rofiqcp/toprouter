export default {
  id: "nscale",
  priority: 52,
  hasFree: true,
  alias: "nscale",
  display: {
    name: "NScale",
    icon: "speed",
    color: "#111827",
    textIcon: "NS",
    website: "https://nscale.com",
    notice: {
      text: "Free onboarding credit for new accounts (not recurring). OpenAI-compatible inference API.",
      apiKeyUrl: "https://console.nscale.com",
    },
  },
  category: "freeTier",
  authType: "apikey",
  authModes: ["apikey"],
  passthroughModels: true,
  transport: {
    baseUrl: "https://inference.api.nscale.com/v1/chat/completions",
    validateUrl: "https://inference.api.nscale.com/v1/models",
  },
  models: [
    { id: "moonshotai/Kimi-K2.5", name: "Kimi K2.5" },
    { id: "Qwen/Qwen3-235B-A22B-Instruct-2507", name: "Qwen3 235B A22B" },
    { id: "openai/gpt-oss-120b", name: "GPT-OSS 120B" },
    { id: "openai/gpt-oss-20b", name: "GPT-OSS 20B" },
    { id: "meta-llama/Llama-4-Scout-17B-16E-Instruct", name: "Llama 4 Scout" },
    { id: "meta-llama/Llama-3.3-70B-Instruct", name: "Llama 3.3 70B" },
  ],
};
