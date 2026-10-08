export default {
  id: "scaleway", priority: 55, alias: "scw", hasFree: true,
  display: { name: "Scaleway", icon: "cloud_queue", color: "#4F0599", textIcon: "SC", website: "https://scaleway.com",
    notice: { text: "New accounts receive a 1M-token Generative APIs free allowance; usage after the grant is paid.", apiKeyUrl: "https://console.scaleway.com/iam/api-keys" } },
  category: "freeTier", authType: "apikey", authModes: ["apikey"],
  transport: { baseUrl: "https://api.scaleway.ai/v1/chat/completions", validateUrl: "https://api.scaleway.ai/v1/models" },
  models: [
    { id: "qwen3-235b-a22b-instruct-2507", name: "Qwen3 235B A22B" },
    { id: "llama-3.1-70b-instruct", name: "Llama 3.1 70B" },
    { id: "mistral-small-3.2-24b-instruct-2506", name: "Mistral Small 3.2 24B" },
    { id: "deepseek-v3-0324", name: "DeepSeek V3" },
    { id: "gpt-oss-120b", name: "GPT-OSS 120B" }
  ]
};
