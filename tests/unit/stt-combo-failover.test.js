import { describe, it, expect, vi, beforeEach } from "vitest";

const handleSttCoreMock = vi.fn();

vi.mock("@/lib/localDb", () => ({
  getSettings: vi.fn(async () => ({ requireApiKey: false })),
  getCustomModels: vi.fn(async () => []),
  getProviderConnections: vi.fn(async () => []),
  getComboByName: vi.fn(async (name) => {
    if (name === "qwen-stt") {
      return {
        name: "qwen-stt",
        kind: "stt",
        models: ["alims-intl/qwen3.8-omni-flash", "alims-intl/qwen3-asr-flash", "cx/transcribe"],
      };
    }
    return null;
  }),
}));

vi.mock("@/sse/services/model.js", () => ({
  getModelInfo: vi.fn(async (modelStr) => {
    if (modelStr === "qwen-stt") return { provider: null, model: "qwen-stt" };
    if (modelStr === "alims-intl/qwen3.8-omni-flash") return { provider: "alims-intl", model: "qwen3.8-omni-flash" };
    if (modelStr === "alims-intl/qwen3-asr-flash") return { provider: "alims-intl", model: "qwen3-asr-flash" };
    if (modelStr === "cx/transcribe") return { provider: "codex", model: "transcribe" };
    return { provider: null, model: null };
  }),
  getComboModels: vi.fn(async (modelStr) => {
    if (modelStr === "qwen-stt") {
      return ["alims-intl/qwen3.8-omni-flash", "alims-intl/qwen3-asr-flash", "cx/transcribe"];
    }
    return null;
  }),
}));

vi.mock("@/sse/services/auth.js", () => ({
  extractApiKey: vi.fn(() => "sk-test"),
  isValidApiKey: vi.fn(async () => true),
  getProviderCredentials: vi.fn(async (provider) => ({
    connectionId: `${provider}-conn-1`,
    connectionName: `${provider}-main`,
    apiKey: provider === "codex" ? undefined : "sk-upstream",
    accessToken: provider === "codex" ? "oauth-tok" : undefined,
    authType: provider === "codex" ? "oauth" : "apikey",
  })),
  markAccountUnavailable: vi.fn(async () => ({ shouldFallback: false })),
  clearAccountError: vi.fn(async () => {}),
}));

vi.mock("@/sse/services/requestAdmission.js", () => ({
  withRequestAdmission: (_req, fn) => fn(_req),
}));
vi.mock("@/sse/services/keyPolicy.js", () => ({
  enforceKeyTarget: vi.fn(async () => null),
}));
vi.mock("@/sse/services/keyAccess.js", () => ({
  getKeyAccessContext: vi.fn(async () => ({})),
  enforceKeyAccessResolved: vi.fn(async () => null),
}));
vi.mock("@/sse/services/tokenRefresh.js", () => ({
  checkAndRefreshToken: vi.fn(async (_p, creds) => creds),
}));
vi.mock("@/lib/network/connectionProxy.js", () => ({
  resolveConnectionProxyConfig: vi.fn(async () => undefined),
}));
vi.mock("open-sse/handlers/sttCore.js", () => ({
  handleSttCore: (...args) => handleSttCoreMock(...args),
}));

import { handleStt } from "../../src/sse/handlers/stt.js";

describe("handleStt Combo failover & Codex language stripping", () => {
  beforeEach(() => {
    handleSttCoreMock.mockReset();
  });

  it("fails over across STT combo legs and strips unsupported language/prompt when reaching codex/transcribe", async () => {
    const seenCalls = [];
    handleSttCoreMock.mockImplementation(async ({ provider, model, formData }) => {
      seenCalls.push({
        provider,
        model,
        language: formData.get("language"),
        prompt: formData.get("prompt"),
      });
      if (provider === "alims-intl") {
        return { success: false, status: 429, error: "Free quota exhausted" };
      }
      return {
        success: true,
        response: new Response(JSON.stringify({ text: "Oke, kerjakan semuanya." }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      };
    });

    const fd = new FormData();
    fd.set("file", new File([Buffer.from("OggS")], "voice.ogg", { type: "audio/ogg" }));
    fd.set("model", "qwen-stt");
    fd.set("language", "id");
    fd.set("prompt", "Hermes TopRouter");

    const req = new Request("http://127.0.0.1:20128/v1/audio/transcriptions", { method: "POST", body: fd });
    const res = await handleStt(req);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ text: "Oke, kerjakan semuanya." });

    expect(seenCalls).toEqual([
      { provider: "alims-intl", model: "qwen3.8-omni-flash", language: "id", prompt: "Hermes TopRouter" },
      { provider: "alims-intl", model: "qwen3-asr-flash", language: "id", prompt: "Hermes TopRouter" },
      { provider: "codex", model: "transcribe", language: null, prompt: null },
    ]);
  });
});
