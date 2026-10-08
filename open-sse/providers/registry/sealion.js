export default {
  id: "sealion", priority: 30, alias: "sealion", hasFree: true,
  display: { name: "SEA-LION", icon: "water", color: "#14B8A6", textIcon: "SL", website: "https://sea-lion.ai",
    notice: { text: "AI Singapore free API tier (10 RPM). Sign in and paste your API key.", apiKeyUrl: "https://sea-lion.ai/" } },
  category: "freeTier", authType: "apikey", authModes: ["apikey"],
  transport: { baseUrl: "https://api.sea-lion.ai/v1/chat/completions", validateUrl: "https://api.sea-lion.ai/v1/models" },
  models: [
    { id: "aisingapore/Llama-SEA-LION-v3.5-70B-R", name: "Llama SEA-LION v3.5 70B R", contextLength: 131072 },
    { id: "aisingapore/Llama-SEA-LION-v3-70B-IT", name: "Llama SEA-LION v3 70B IT", contextLength: 131072 },
    { id: "aisingapore/Gemma-SEA-LION-v4-27B-IT", name: "Gemma SEA-LION v4 27B IT", contextLength: 131072 },
    { id: "aisingapore/Qwen-SEA-LION-v4.5-27B-IT", name: "Qwen SEA-LION v4.5 27B IT", contextLength: 32768 }
  ]
};
