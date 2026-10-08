export default {
  id: "ovhcloud", priority: 20, alias: "ovh", hasFree: true, noAuth: true,
  display: { name: "OVHcloud AI", icon: "cloud", color: "#0050D7", textIcon: "OVH", website: "https://endpoints.ai.cloud.ovh.net",
    notice: { text: "Anonymous free access: 2 requests/minute per IP per model. Add an API key for higher limits.", apiKeyUrl: "https://endpoints.ai.cloud.ovh.net/" } },
  category: "freeTier", authType: "apikey", authModes: ["apikey"], passthroughModels: true,
  transport: { baseUrl: "https://oai.endpoints.kepler.ai.cloud.ovh.net/v1/chat/completions",
    validateUrl: "https://oai.endpoints.kepler.ai.cloud.ovh.net/v1/models", noAuth: true, executor: "optional-bearer" },
  modelsFetcher: { url: "https://oai.endpoints.kepler.ai.cloud.ovh.net/v1/models", type: "openai-all" },
  models: [
    { id: "gpt-oss-20b", name: "GPT-OSS 20B" },
    { id: "Meta-Llama-3_3-70B-Instruct", name: "Llama 3.3 70B" },
    { id: "Qwen3-Coder-30B-A3B-Instruct", name: "Qwen3 Coder 30B A3B" },
    { id: "Mistral-Small-3.2-24B-Instruct-2506", name: "Mistral Small 3.2 24B" }
  ]
};
