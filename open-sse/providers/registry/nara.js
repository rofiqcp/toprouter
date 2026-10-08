export default {
  id: "nara", priority: 30, alias: "nara", hasFree: true,
  display: { name: "NaraRouter", icon: "hub", color: "#8B5CF6", textIcon: "NR", website: "https://router.bynara.id",
    notice: { text: "Recurring free plan with daily quota. Create a free key after account/Telegram verification.", apiKeyUrl: "https://router.bynara.id/" } },
  category: "freeTier", authType: "apikey", authModes: ["apikey"],
  transport: { baseUrl: "https://router.bynara.id/v1/chat/completions", validateUrl: "https://router.bynara.id/v1/models" },
  models: [
    { id: "agnes-2.0-flash", name: "Agnes 2.0 Flash", contextLength: 262144 },
    { id: "agnes-2.5-flash", name: "Agnes 2.5 Flash", contextLength: 524288 },
    { id: "laguna-s-2.1", name: "Laguna S 2.1", contextLength: 262144 },
    { id: "minimax-m3-free", name: "MiniMax M3 Free", contextLength: 1000000 },
    { id: "mistral-large", name: "Mistral Large", contextLength: 252000 },
    { id: "mistral-medium-3-5", name: "Mistral Medium 3.5", contextLength: 256000 },
    { id: "stepfun-3.7-flash", name: "StepFun 3.7 Flash", contextLength: 262144 }
  ]
};
