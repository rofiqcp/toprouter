export default {
  id: "qwen-cli",
  priority: 25,
  alias: "qw",
  uiAlias: "qw",
  display: {
    name: "Qwen CLI",
    icon: "terminal",
    color: "#5B55D5",
    website: "https://github.com/QwenLM/qwen-code",
    notice: {
      text: "Uses the Qwen Account subscription signed in on this server. The official Qwen CLI manages OAuth and token renewal; TopRouter never copies subscription tokens.",
      signupUrl: "https://chat.qwen.ai",
    },
  },
  category: "oauth",
  features: { usage: true },
  transport: {
    baseUrl: "local:qwen-cli",
    format: "openai",
  },
  models: [
    { id: "qwen4-max", name: "Qwen 4 Max" },
    { id: "qwen3.8-max", name: "Qwen 3.8 Max" },
    { id: "qwen3.8-flash", name: "Qwen 3.8 Flash" },
  ],
};