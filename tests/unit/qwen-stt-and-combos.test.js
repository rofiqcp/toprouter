import { describe, it, expect, vi, afterEach } from "vitest";
import alimsIntl from "../../open-sse/providers/registry/alims-intl.js";
import { handleSttCore } from "../../open-sse/handlers/sttCore.js";
import { collapseRepetitionDegeneration, parseSseOrJsonCompletion, QWEN_OMNI_BASE_PROMPT } from "../../open-sse/handlers/qwenStt.js";
import { getModelInfoCore, resolveProviderAlias } from "../../open-sse/services/model.js";
import { getCapabilitiesForModel } from "../../open-sse/providers/capabilities.js";
import { stripUnsupportedModalities } from "../../open-sse/translator/concerns/modality.js";
import { FORMATS } from "../../open-sse/translator/formats.js";
import { convertOpenAIContentToParts } from "../../open-sse/translator/formats/gemini.js";

const originalFetch = global.fetch;

afterEach(() => {
  global.fetch = originalFetch;
});

describe("Qwen Omni & ASR STT + TopRouter audio bugfixes", () => {
  it("registers Qwen Omni & Qwen3 ASR Flash STT models and aliases on alims-intl", () => {
    expect(alimsIntl.serviceKinds).toContain("stt");
    expect(resolveProviderAlias("alibaba-intl")).toBe("alims-intl");
    expect(resolveProviderAlias("qwen-omni")).toBe("alims-intl");
    const sttModels = alimsIntl.models.filter((m) => m.kind === "stt");
    expect(sttModels.map((m) => m.id)).toEqual(
      expect.arrayContaining(["qwen3.8-omni-flash", "qwen3.5-omni-flash", "qwen3.5-omni-plus", "qwen3-asr-flash"])
    );
  });

  it("infers bare Whisper and Qwen Omni/ASR models to active provider families instead of openai", async () => {
    await expect(getModelInfoCore("whisper-large-v3-turbo", {})).resolves.toEqual({
      provider: "groq",
      model: "whisper-large-v3-turbo",
    });
    await expect(getModelInfoCore("qwen3.8-omni-flash", {})).resolves.toEqual({
      provider: "alims-intl",
      model: "qwen3.8-omni-flash",
    });
    await expect(getModelInfoCore("qwen3-asr-flash", {})).resolves.toEqual({
      provider: "alims-intl",
      model: "qwen3-asr-flash",
    });
  });

  it("marks qwen*asr* and qwen*omni* as audioInput=true so modality stripping keeps input_audio", () => {
    for (const model of ["qwen3.8-omni-flash", "qwen3.5-omni-plus", "qwen3-asr-flash"]) {
      const caps = getCapabilitiesForModel("alims-intl", model);
      expect(caps.audioInput).toBe(true);
      const body = {
        model,
        messages: [{ role: "user", content: [{ type: "input_audio", input_audio: { data: "AAAA", format: "ogg" } }] }],
      };
      stripUnsupportedModalities(body, FORMATS.OPENAI, caps);
      expect(body.messages[0].content[0].type).toBe("input_audio");
    }
  });

  it("strips data: URI prefix when translating OpenAI input_audio to Gemini inlineData", () => {
    const parts = convertOpenAIContentToParts([
      { type: "input_audio", input_audio: { data: "data:audio/ogg;base64,T2dnUw==", format: "ogg" } },
      { type: "text", text: "transcribe" },
    ]);
    const inline = parts.find((p) => p.inlineData);
    expect(inline).toEqual({
      inlineData: { mime_type: "audio/ogg", data: "T2dnUw==" },
    });
  });

  it("sends exact Qwen Code omni_transcribe_audio SSE payload and collapses repetition degeneration", async () => {
    let capturedUrl = "";
    let capturedBody = null;
    global.fetch = vi.fn().mockImplementation(async (url, init) => {
      capturedUrl = String(url);
      capturedBody = JSON.parse(init.body);
      const sse = [
        'data: {"choices":[{"delta":{"content":"Oke, kerjakan "}}]}',
        `data: ${JSON.stringify({ choices: [{ delta: { content: 'semuanya.' + ' ya'.repeat(12) } }] })}`,
        'data: {"choices":[],"usage":{"total_tokens":42}}',
        "data: [DONE]",
      ].join("\n");
      return new Response(sse, { status: 200, headers: { "Content-Type": "text/event-stream" } });
    });

    const formData = new FormData();
    formData.set("file", new File([Buffer.from("OggS-fake-voice")], "voice.ogg", { type: "audio/ogg" }));
    formData.set("model", "alims-intl/qwen3.8-omni-flash");
    formData.set("language", "id");

    const res = await handleSttCore({
      provider: "alims-intl",
      model: "qwen3.8-omni-flash",
      formData,
      credentials: { apiKey: "sk-test-dashscope" },
      sttConfig: alimsIntl.sttConfig,
    });

    expect(res.success).toBe(true);
    expect(capturedUrl).toBe("https://dashscope-intl.aliyuncs.com/compatible-mode/v1/chat/completions");
    expect(capturedBody.model).toBe("qwen3.8-omni-flash");
    expect(capturedBody.stream).toBe(true);
    expect(capturedBody.modalities).toEqual(["text"]);
    expect(capturedBody.messages[0].content[0].type).toBe("input_audio");
    expect(capturedBody.messages[0].content[0].input_audio.format).toBe("ogg");
    expect(capturedBody.messages[0].content[0].input_audio.data.startsWith("data:audio/ogg;base64,")).toBe(true);
    expect(capturedBody.messages[0].content[1].text).toBe(`${QWEN_OMNI_BASE_PROMPT}音频语言：id。`);

    const json = await res.response.json();
    expect(json.text).toBe("Oke, kerjakan semuanya. ya");
  });

  it("dispatches qwen3-asr-flash via qwen-asr-stt transport with asr_options", async () => {
    let capturedBody = null;
    global.fetch = vi.fn().mockImplementation(async (_url, init) => {
      capturedBody = JSON.parse(init.body);
      return new Response(JSON.stringify({
        choices: [{ message: { role: "assistant", content: "Halo dunia.", annotations: [{ language: "id" }] } }],
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const formData = new FormData();
    formData.set("file", new File([Buffer.from("OggS-fake-voice")], "voice.oga", { type: "audio/ogg" }));
    formData.set("language", "id");
    formData.set("response_format", "verbose_json");

    const res = await handleSttCore({
      provider: "alims-intl",
      model: "qwen3-asr-flash",
      formData,
      credentials: { apiKey: "sk-test-dashscope" },
      sttConfig: alimsIntl.sttConfig,
    });

    expect(res.success).toBe(true);
    expect(capturedBody.model).toBe("qwen3-asr-flash");
    expect(capturedBody.asr_options).toEqual({ language: "id", enable_itn: false });
    const json = await res.response.json();
    expect(json).toEqual({ text: "Halo dunia.", language: "id" });
  });

  it("collapses trailing repetition degeneration identically to Qwen Code", () => {
    const repeated = "Terima kasih " + "banyak ".repeat(10);
    const out = collapseRepetitionDegeneration(repeated);
    expect(out.degenerated).toBe(true);
    expect(out.text).toBe("Terima kasih banyak");
    expect(parseSseOrJsonCompletion('{"choices":[{"message":{"content":"Tes"}}]}').text).toBe("Tes");
  });
});
