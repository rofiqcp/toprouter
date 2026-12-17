export const CODEBUDDY_CLI_MODELS = [
  "hy4std", "hy4flash-free", "hy4flash", "deepseek-v4.1-flash",
  "glm-5.3", "glm-5.3-flash", "glm-5.2", "space-bunny",
  "minimax-m3.1-flash", "minimax-m2.7", "kimi-k3.1-pro", "kimi-k3-1",
  "kimi-k2.8-preview", "deepseek-v4-pro", "step-5-preview", "mimo-v2.6-pro",
];

export default {
  id: "codebuddy",
  priority: 90,
  display: {
    name: "CodeBuddy",
    icon: "terminal",
    color: "#006EFF",
    website: "https://www.codebuddy.cn/cli/",
    notice: {
      text: "Connect a Chinese or International account using the official CodeBuddy CLI. Each account has an isolated .codebuddy profile and the CLI manages authentication and renewal. Model availability depends on the account.",
      signupUrl: "https://www.codebuddy.cn/cli/",
    },
  },
  category: "oauth",
  features: { usage: true },
  transport: { baseUrl: "local:codebuddy", format: "openai" },
  models: CODEBUDDY_CLI_MODELS.map(id => ({ id, name: id })),
};
