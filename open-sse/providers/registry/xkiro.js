export default {
  id: "xkiro", priority: 30, alias: "xkiro", hasFree: true,
  display: { name: "xKiro", icon: "bolt", color: "#EC4899", textIcon: "XK", website: "https://xkiro.com",
    notice: { text: "Free plan includes a daily token allowance. /v1/usage is used to validate the key.", apiKeyUrl: "https://xkiro.com/" } },
  category: "freeTier", authType: "apikey", authModes: ["apikey"], passthroughModels: true,
  transport: { baseUrl: "https://api.xkiro.com/v1/chat/completions", validateUrl: "https://api.xkiro.com/v1/usage" },
  models: [
    { id: "minimax/minimax-m3:free", name: "MiniMax M3 Free", contextLength: 1000000 },
    { id: "qwen/qwen3.8-max:free", name: "Qwen3.8 Max Free", contextLength: 1000000 },
    { id: "qwen/qwen3-coder-plus:free", name: "Qwen3 Coder Plus Free", contextLength: 1048576 },
    { id: "qwen/qwen3.5-flash:free", name: "Qwen3.5 Flash Free", contextLength: 1000000 },
    { id: "minimax/minimax-m2.7:free", name: "MiniMax M2.7 Free", contextLength: 204800 }
  ]
};
