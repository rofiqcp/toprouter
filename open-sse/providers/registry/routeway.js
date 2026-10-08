export default {
  id: "routeway", priority: 35, alias: "routeway", hasFree: true,
  display: { name: "Routeway", icon: "alt_route", color: "#06B6D4", textIcon: "RW", website: "https://routeway.ai",
    notice: { text: "Starter free plan: 200 requests/day on experimental/free routes.", apiKeyUrl: "https://routeway.ai/" } },
  category: "freeTier", authType: "apikey", authModes: ["apikey"], passthroughModels: true,
  transport: { baseUrl: "https://api.routeway.ai/v1/chat/completions", validateUrl: "https://api.routeway.ai/v1/models",
    headers: { "User-Agent": "Mozilla/5.0 TopRouter/1.0" } },
  models: [
    { id: "llama-3.3-70b-instruct:free", name: "Llama 3.3 70B Free", contextLength: 131072 },
    { id: "nemotron-3-nano-30b-a3b:free", name: "Nemotron 3 Nano 30B Free", contextLength: 256000 },
    { id: "step-3.7-flash:free", name: "Step 3.7 Flash Free", contextLength: 256000 },
    { id: "laguna-m.1:free", name: "Laguna M.1 Free", contextLength: 131072 }
  ]
};
