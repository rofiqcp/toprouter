export default {
  id: "pollinations", priority: 15, alias: "pol", hasFree: true,
  display: { name: "Pollinations", icon: "local_florist", color: "#F97316", textIcon: "PL", website: "https://pollinations.ai",
    notice: { text: "Free/community access currently requires a Pollinations API key. Create a key, paste it here, then use free/community models.", apiKeyUrl: "https://enter.pollinations.ai/keys" } },
  category: "freeTier", authType: "apikey", authModes: ["apikey"], passthroughModels: true,
  transport: { baseUrl: "https://gen.pollinations.ai/v1/chat/completions", validateUrl: "https://gen.pollinations.ai/account/key" },
  modelsFetcher: { url: "https://gen.pollinations.ai/v1/models", type: "pollinations-free" },
  models: [
    { id: "openai", name: "OpenAI Free Route" }, { id: "openai-fast", name: "OpenAI Fast" },
    { id: "openai-large", name: "OpenAI Large" }, { id: "qwen-coder", name: "Qwen Coder" },
    { id: "mistral", name: "Mistral" }, { id: "deepseek", name: "DeepSeek" },
    { id: "grok", name: "Grok" }, { id: "gemini-flash-lite-3.1", name: "Gemini Flash Lite 3.1" },
    { id: "perplexity-fast", name: "Perplexity Fast" }, { id: "perplexity-reasoning", name: "Perplexity Reasoning" }
  ]
};
