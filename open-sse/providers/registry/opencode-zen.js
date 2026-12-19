// Official OpenCode Console API: https://opencode.ai/docs/console/api/inference/
import { OPENCODE_CONSOLE_OAUTH } from "../shared.js";

export default {
  "id": "opencode-zen",
  "alias": "ocz",
  "priority": 42,
  "display": {
    "name": "OpenCode Console (Zen)",
    "icon": "terminal",
    "color": "#7C6DF2",
    "textIcon": "OZ",
    "website": "https://opencode.ai",
    "notice": {
      "text": "Official paid Console API. Sign in with your OpenCode Console account or use a personal or service-account API key. Free chat models are excluded.",
      "apiKeyUrl": "https://opencode.ai/auth"
    }
  },
  "category": "apikey",
  "authType": "apikey",
  // Upstream v0.6.3: OpenCode Console device sign-in, same account as the API key.
  "authModes": ["oauth", "apikey"],
  "hasOAuth": true,
  "oauth": OPENCODE_CONSOLE_OAUTH,
  "transport": {
    "baseUrl": "https://opencode.ai/inference/openai/v1/chat/completions",
    "format": "openai",
    "auth": {
      "combined": true,
      "header": "Authorization",
      "scheme": "bearer"
    }
  },
  "transports": [
    {
      "format": "openai",
      "baseUrl": "https://opencode.ai/inference/openai/v1/chat/completions",
      "auth": {
        "combined": true,
        "header": "Authorization",
        "scheme": "bearer"
      }
    },
    {
      "format": "openai-responses",
      "baseUrl": "https://opencode.ai/inference/openai/v1/responses",
      "auth": {
        "combined": true,
        "header": "Authorization",
        "scheme": "bearer"
      }
    },
    {
      "format": "claude",
      "baseUrl": "https://opencode.ai/inference/anthropic/v1/messages",
      "auth": {
        "combined": true,
        "header": "Authorization",
        "scheme": "bearer"
      }
    }
  ],
  "models": [
    {
      "id": "deepseek-v4.1-flash",
      "name": "deepseek-v4.1-flash",
      "targetFormat": "openai",
      "supportedFormats": [
        "openai"
      ]
    },
    {
      "id": "deepseek-v4-pro",
      "name": "deepseek-v4-pro",
      "targetFormat": "openai",
      "supportedFormats": [
        "openai"
      ]
    },
    {
      "id": "minimax-m3",
      "name": "minimax-m3",
      "targetFormat": "openai",
      "supportedFormats": [
        "openai"
      ]
    },
    {
      "id": "minimax-m2.7",
      "name": "minimax-m2.7",
      "targetFormat": "openai",
      "supportedFormats": [
        "openai"
      ]
    },
    {
      "id": "minimax-m2.5",
      "name": "minimax-m2.5",
      "targetFormat": "openai",
      "supportedFormats": [
        "openai"
      ]
    },
    {
      "id": "glm-5.3-flash",
      "name": "glm-5.3-flash",
      "targetFormat": "openai",
      "supportedFormats": [
        "openai"
      ]
    },
    {
      "id": "glm-5.3",
      "name": "glm-5.3",
      "targetFormat": "openai",
      "supportedFormats": [
        "openai"
      ]
    },
    {
      "id": "kimi-k2.5",
      "name": "kimi-k2.5",
      "targetFormat": "openai",
      "supportedFormats": [
        "openai"
      ]
    },
    {
      "id": "kimi-k2.6",
      "name": "kimi-k2.6",
      "targetFormat": "openai",
      "supportedFormats": [
        "openai"
      ]
    },
    {
      "id": "kimi-k3",
      "name": "kimi-k3",
      "targetFormat": "openai",
      "supportedFormats": [
        "openai"
      ]
    },
    {
      "id": "kimi-k3.1-pro",
      "name": "kimi-k3.1-pro",
      "targetFormat": "openai",
      "supportedFormats": [
        "openai"
      ]
    },
    {
      "id": "mistral-large-4",
      "name": "mistral-large-4",
      "targetFormat": "openai",
      "supportedFormats": [
        "openai"
      ]
    },
    {
      "id": "qwen3.8-max",
      "name": "qwen3.8-max",
      "targetFormat": "openai",
      "supportedFormats": [
        "openai"
      ]
    },
    {
      "id": "gpt-6.2-astra",
      "name": "gpt-6.2-astra",
      "targetFormat": "openai-responses",
      "supportedFormats": [
        "openai-responses"
      ]
    },
    {
      "id": "gpt-6.2-sol",
      "name": "gpt-6.2-sol",
      "targetFormat": "openai-responses",
      "supportedFormats": [
        "openai-responses"
      ]
    },
    {
      "id": "gpt-6-astra",
      "name": "gpt-6-astra",
      "targetFormat": "openai-responses",
      "supportedFormats": [
        "openai-responses"
      ]
    },
    {
      "id": "gpt-6-sol",
      "name": "gpt-6-sol",
      "targetFormat": "openai-responses",
      "supportedFormats": [
        "openai-responses"
      ]
    },
    {
      "id": "gpt-6.1-sol",
      "name": "gpt-6.1-sol",
      "targetFormat": "openai-responses",
      "supportedFormats": [
        "openai-responses"
      ]
    },
    {
      "id": "gpt-6-luna",
      "name": "gpt-6-luna",
      "targetFormat": "openai-responses",
      "supportedFormats": [
        "openai-responses"
      ]
    },
    {
      "id": "gpt-5.6-sol",
      "name": "gpt-5.6-sol",
      "targetFormat": "openai-responses",
      "supportedFormats": [
        "openai-responses"
      ]
    },
    {
      "id": "gpt-5.6-terra",
      "name": "gpt-5.6-terra",
      "targetFormat": "openai-responses",
      "supportedFormats": [
        "openai-responses"
      ]
    },
    {
      "id": "gpt-5.6-luna",
      "name": "gpt-5.6-luna",
      "targetFormat": "openai-responses",
      "supportedFormats": [
        "openai-responses"
      ]
    },
    {
      "id": "gpt-5.5",
      "name": "gpt-5.5",
      "targetFormat": "openai-responses",
      "supportedFormats": [
        "openai-responses"
      ]
    },
    {
      "id": "gpt-5.5-pro",
      "name": "gpt-5.5-pro",
      "targetFormat": "openai-responses",
      "supportedFormats": [
        "openai-responses"
      ]
    },
    {
      "id": "gpt-5.4",
      "name": "gpt-5.4",
      "targetFormat": "openai-responses",
      "supportedFormats": [
        "openai-responses"
      ]
    },
    {
      "id": "gpt-5.4-mini",
      "name": "gpt-5.4-mini",
      "targetFormat": "openai-responses",
      "supportedFormats": [
        "openai-responses"
      ]
    },
    {
      "id": "gpt-5.4-nano",
      "name": "gpt-5.4-nano",
      "targetFormat": "openai-responses",
      "supportedFormats": [
        "openai-responses"
      ]
    },
    {
      "id": "grok-4.7",
      "name": "grok-4.7",
      "targetFormat": "openai-responses",
      "supportedFormats": [
        "openai-responses"
      ]
    },
    {
      "id": "grok-4.6",
      "name": "grok-4.6",
      "targetFormat": "openai-responses",
      "supportedFormats": [
        "openai-responses"
      ]
    },
    {
      "id": "grok-4.5",
      "name": "grok-4.5",
      "targetFormat": "openai-responses",
      "supportedFormats": [
        "openai-responses"
      ]
    },
    {
      "id": "muse-ember-1.0",
      "name": "muse-ember-1.0",
      "targetFormat": "openai-responses",
      "supportedFormats": [
        "openai-responses"
      ]
    },
    {
      "id": "muse-wonder-1.0",
      "name": "muse-wonder-1.0",
      "targetFormat": "openai-responses",
      "supportedFormats": [
        "openai-responses"
      ]
    },
    {
      "id": "muse-spark-1.3",
      "name": "muse-spark-1.3",
      "targetFormat": "openai-responses",
      "supportedFormats": [
        "openai-responses"
      ]
    },
    {
      "id": "claude-fable-5-2",
      "name": "claude-fable-5-2",
      "targetFormat": "claude",
      "supportedFormats": [
        "claude"
      ]
    },
    {
      "id": "claude-opus-5-5",
      "name": "claude-opus-5-5",
      "targetFormat": "claude",
      "supportedFormats": [
        "claude"
      ]
    },
    {
      "id": "claude-opus-5",
      "name": "claude-opus-5",
      "targetFormat": "claude",
      "supportedFormats": [
        "claude"
      ]
    },
    {
      "id": "claude-sonnet-5-5",
      "name": "claude-sonnet-5-5",
      "targetFormat": "claude",
      "supportedFormats": [
        "claude"
      ]
    },
    {
      "id": "claude-sonnet-5",
      "name": "claude-sonnet-5",
      "targetFormat": "claude",
      "supportedFormats": [
        "claude"
      ]
    },
    {
      "id": "claude-haiku-5-5",
      "name": "claude-haiku-5-5",
      "targetFormat": "claude",
      "supportedFormats": [
        "claude"
      ]
    },
    {
      "id": "qwen3.8-flash",
      "name": "qwen3.8-flash",
      "targetFormat": "claude",
      "supportedFormats": [
        "claude"
      ]
    },
    {
      "id": "qwen3.6-plus",
      "name": "qwen3.6-plus",
      "targetFormat": "claude",
      "supportedFormats": [
        "claude"
      ]
    },
    {
      "id": "qwen3.5-plus",
      "name": "qwen3.5-plus",
      "targetFormat": "claude",
      "supportedFormats": [
        "claude"
      ]
    },
    {
      "id": "jev-1.14",
      "name": "jev-1.14",
      "kind": "systemone"
    },
    {
      "id": "jev-1.13",
      "name": "jev-1.13",
      "kind": "systemone"
    },
    {
      "id": "gpt-6-luna-decision",
      "name": "gpt-6-luna-decision",
      "kind": "systemone"
    },
    {
      "id": "gemini-decision-1",
      "name": "gemini-decision-1",
      "kind": "systemone"
    }
  ],
  "serviceKinds": [
    "llm",
    "systemone"
  ],
  "systemoneConfig": {
    "baseUrl": "https://opencode.ai/inference/systemone/v1/systemone",
    "authType": "apikey",
    "authHeader": "bearer"
  }
};
