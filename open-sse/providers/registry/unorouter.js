export default {
  id: "unorouter", priority: 35, alias: "unorouter", hasFree: true,
  display: { name: "UnoRouter", icon: "device_hub", color: "#22C55E", textIcon: "UR", website: "https://unorouter.com",
    notice: { text: "Free routes use the :free suffix. Create a key, paste it here, then refresh the live model catalog.", apiKeyUrl: "https://unorouter.com/en/token" } },
  category: "freeTier", authType: "apikey", authModes: ["apikey"], passthroughModels: true,
  transport: { baseUrl: "https://api.unorouter.com/v1/chat/completions", validateUrl: "https://api.unorouter.com/v1/models" },
  models: []
};
