export default {
  id: "modelscope",
  priority: 20,
  hasFree: true,
  alias: "ms",
  display: {
    name: "ModelScope API-Inference",
    icon: "hub",
    color: "#5B8FF9",
    textIcon: "MS",
    website: "https://modelscope.cn",
    notice: {
      text: "ModelScope API-Inference offers a recurring free request allowance. The live OpenAI-compatible catalog is imported from api-inference.modelscope.cn.",
      apiKeyUrl: "https://modelscope.cn/my/myaccesstoken",
    },
  },
  category: "freeTier",
  authType: "apikey",
  authModes: ["apikey"],
  passthroughModels: true,
  transport: {
    baseUrl: "https://api-inference.modelscope.cn/v1/chat/completions",
    validateUrl: "https://api-inference.modelscope.cn/v1/models",
  },
  modelsFetcher: { url: "https://api-inference.modelscope.cn/v1/models", type: "openai-all" },
  models: [],
};
