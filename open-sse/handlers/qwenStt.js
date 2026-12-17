import { Buffer } from "node:buffer";
import { spawn } from "node:child_process";
import { promises as fs } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { createErrorResult } from "../utils/error.js";
import { HTTP_STATUS } from "../config/runtimeConfig.js";

// Exact constants from Qwen Code (OmniTranscribeAudioTool / chunk-C2SA7CXO.js)
export const QWEN_OMNI_BASE_PROMPT = "请逐字转写这段音频的内容，只输出转写文本，不要添加任何解释。";
const MAX_SINGLE_INPUT_BYTES = 10 * 1024 * 1024; // 10 MiB
const CHUNK_SECONDS = 180;
const CHUNK_CONCURRENCY = 3;
const MAX_SEGMENT_COUNT = 512;
const CHUNK_AUDIO_ARGS = ["-vn", "-c:a", "aac", "-b:a", "32k", "-ar", "16000", "-ac", "1"];

const REPETITION_MIN_REPS = 8;
const REPETITION_MIN_SPAN = 24;
const REPETITION_MAX_UNIT = 64;

const SUPPORTED_OMNI_FORMATS = {
  "audio/wav": "wav",
  "audio/x-wav": "wav",
  "audio/wave": "wav",
  "audio/mpeg": "mp3",
  "audio/mp3": "mp3",
  "audio/aac": "aac",
  "audio/flac": "flac",
  "audio/x-flac": "flac",
  "audio/ogg": "ogg",
  "audio/opus": "ogg",
  "audio/mp4": "m4a",
  "audio/x-m4a": "m4a",
  "audio/m4a": "m4a",
};

const EXT_TO_MIME = {
  wav: "audio/wav",
  mp3: "audio/mpeg",
  mpga: "audio/mpeg",
  mpeg: "audio/mpeg",
  aac: "audio/aac",
  flac: "audio/flac",
  ogg: "audio/ogg",
  oga: "audio/ogg",
  opus: "audio/ogg",
  m4a: "audio/mp4",
  mp4: "audio/mp4",
};

const CORS_HEADERS = { "Access-Control-Allow-Origin": "*" };

export function collapseRepetitionDegeneration(text) {
  if (typeof text !== "string" || !text) return { text: "", degenerated: false };
  let best;
  for (let unitLen = 1; unitLen <= REPETITION_MAX_UNIT; unitLen++) {
    if (unitLen * REPETITION_MIN_REPS > text.length) break;
    const unit = text.slice(text.length - unitLen);
    if (unit.trim().length === 0) continue;
    let reps = 1;
    while ((reps + 1) * unitLen <= text.length && text.startsWith(unit, text.length - (reps + 1) * unitLen)) {
      reps++;
    }
    if (
      reps >= REPETITION_MIN_REPS &&
      reps * unitLen >= REPETITION_MIN_SPAN &&
      (best === undefined || reps * unitLen > best.reps * best.unitLen)
    ) {
      best = { unitLen, reps };
    }
  }
  if (best === undefined) return { text, degenerated: false };
  return {
    text: text.slice(0, text.length - best.unitLen * (best.reps - 1)).trimEnd(),
    degenerated: true,
  };
}

export function parseSseOrJsonCompletion(bodyText) {
  const trimmed = String(bodyText || "").trim();
  if (!trimmed) return { text: "", language: null };

  // Handle non-streaming JSON response (e.g. qwen3-asr-flash or buffered gateway)
  if (trimmed.startsWith("{")) {
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed?.error) {
        const msg = parsed.error?.message || JSON.stringify(parsed.error);
        throw Object.assign(new Error(msg), { status: HTTP_STATUS.BAD_GATEWAY });
      }
      const msg = parsed?.choices?.[0]?.message;
      const content = typeof msg?.content === "string" ? msg.content
        : Array.isArray(msg?.content) ? msg.content.map((p) => p?.text || "").join("") : "";
      const detectedLang = msg?.annotations?.find?.((a) => a?.language)?.language || null;
      return { text: content, language: detectedLang };
    } catch (err) {
      if (err?.status) throw err;
    }
  }

  // Handle SSE stream (exact Qwen Code parseSseCompletion logic)
  let transcript = "";
  let detectedLang = null;
  for (const rawLine of trimmed.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line.startsWith("data:")) continue;
    const payload = line.slice(5).trim();
    if (payload === "[DONE]") break;
    try {
      const chunk = JSON.parse(payload);
      if (chunk?.error) {
        const msg = chunk.error?.message || JSON.stringify(chunk.error);
        throw Object.assign(new Error(msg), { status: HTTP_STATUS.BAD_GATEWAY });
      }
      const delta = chunk?.choices?.[0]?.delta;
      if (typeof delta?.content === "string") transcript += delta.content;
      const annLang = delta?.annotations?.find?.((a) => a?.language)?.language;
      if (annLang) detectedLang = annLang;
    } catch (err) {
      if (err?.status) throw err;
    }
  }
  return { text: transcript, language: detectedLang };
}

function formatClock(totalSeconds, withHours) {
  const s = Math.round(totalSeconds);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const mm = String(m).padStart(2, "0");
  const ss = String(s % 60).padStart(2, "0");
  return withHours ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

function resolveOmniInputFormat(file) {
  const rawType = String(file?.type || "").toLowerCase().split(";")[0].trim();
  const name = typeof file?.name === "string" ? file.name.toLowerCase() : "";
  const ext = name.includes(".") ? name.split(".").pop() : "";
  if (rawType && SUPPORTED_OMNI_FORMATS[rawType]) {
    // Normalize audio/opus -> audio/ogg so DashScope recognizes Ogg Opus voice notes
    const normalizedMime = rawType === "audio/opus" ? "audio/ogg" : rawType === "audio/x-m4a" || rawType === "audio/m4a" ? "audio/mp4" : rawType;
    return { mimeType: normalizedMime, format: SUPPORTED_OMNI_FORMATS[rawType] };
  }
  const extMime = EXT_TO_MIME[ext];
  if (extMime && SUPPORTED_OMNI_FORMATS[extMime]) {
    return { mimeType: extMime, format: SUPPORTED_OMNI_FORMATS[extMime] };
  }
  return null;
}

function runCmd(cmd, args, { signal, timeoutMs = 45000 } = {}) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    let settled = false;
    const finish = (res) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      resolve(res);
    };
    const onAbort = () => { child.kill("SIGKILL"); finish({ code: -1, stdout, stderr: "aborted" }); };
    const timer = setTimeout(() => { child.kill("SIGKILL"); finish({ code: -1, stdout, stderr: "timeout" }); }, timeoutMs);
    if (signal?.aborted) return onAbort();
    signal?.addEventListener("abort", onAbort, { once: true });
    child.stdout.on("data", (d) => { stdout += d.toString("utf8"); });
    child.stderr.on("data", (d) => { stderr = (stderr + d.toString("utf8")).slice(-4096); });
    child.on("error", (e) => finish({ code: -1, stdout, stderr: e.message }));
    child.on("close", (code) => finish({ code: code ?? -1, stdout, stderr }));
  });
}

async function probeDurationSeconds(filePath, signal) {
  const res = await runCmd("ffprobe", [
    "-v", "error", "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", filePath,
  ], { signal, timeoutMs: 10000 });
  if (res.code !== 0) return null;
  const val = parseFloat(res.stdout.trim());
  return Number.isFinite(val) && val > 0 ? val : null;
}

function resolveChatCompletionsUrl(baseUrl) {
  const clean = String(baseUrl || "").replace(/\/+$/, "");
  if (clean.endsWith("/chat/completions")) return clean;
  return `${clean}/chat/completions`;
}

function buildFinalResponse(text, responseFormat, language) {
  const fmt = String(responseFormat || "json").trim().toLowerCase();
  if (fmt === "text") {
    return {
      success: true,
      response: new Response(text, {
        status: 200,
        headers: { ...CORS_HEADERS, "Content-Type": "text/plain; charset=utf-8" },
      }),
    };
  }
  const payload = fmt === "verbose_json"
    ? { text, ...(language ? { language } : {}) }
    : { text };
  return {
    success: true,
    response: new Response(JSON.stringify(payload), {
      status: 200,
      headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
    }),
  };
}

async function sendSingleAudioRequest({ mode, url, headers, model, dataUri, format, language, userPrompt, signal }) {
  let bodyObj;
  if (mode === "asr") {
    bodyObj = {
      model,
      messages: [
        ...(userPrompt ? [{ role: "system", content: [{ text: userPrompt }] }] : []),
        { role: "user", content: [{ type: "input_audio", input_audio: { data: dataUri } }] },
      ],
      asr_options: {
        ...(language ? { language } : {}),
        enable_itn: false,
      },
    };
  } else {
    // Exact Qwen Code OmniTranscribeAudioTool prompt & payload
    let promptText = QWEN_OMNI_BASE_PROMPT + (language ? `音频语言：${language}。` : "");
    if (userPrompt) promptText += ` (${userPrompt})`;
    bodyObj = {
      model,
      modalities: ["text"],
      stream: true,
      stream_options: { include_usage: true },
      messages: [
        {
          role: "user",
          content: [
            { type: "input_audio", input_audio: { data: dataUri, format } },
            { type: "text", text: promptText },
          ],
        },
      ],
    };
  }

  const reqSignal = AbortSignal.any([...(signal ? [signal] : []), AbortSignal.timeout(90000)]);
  const res = await fetch(url, {
    method: "POST",
    headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify(bodyObj),
    signal: reqSignal,
  });

  const rawBody = await res.text();
  if (!res.ok) {
    let errMsg = rawBody || `Upstream error (${res.status})`;
    try {
      const j = JSON.parse(rawBody);
      errMsg = j?.error?.message || j?.error || j?.message || errMsg;
    } catch { /* keep raw */ }
    return { ok: false, status: res.status, error: typeof errMsg === "string" ? errMsg : JSON.stringify(errMsg) };
  }

  const { text, language: detectedLang } = parseSseOrJsonCompletion(rawBody);
  const collapsed = collapseRepetitionDegeneration(text.trim());
  return { ok: true, text: collapsed.text.trim(), language: detectedLang || language || null };
}

async function transcribeWithQwenEngine({ mode, cfg, file, model, authHeaders, formData, signal }) {
  const language = typeof formData?.get === "function" ? String(formData.get("language") ?? "").trim() : "";
  const userPrompt = typeof formData?.get === "function" ? String(formData.get("prompt") ?? "").trim() : "";
  const responseFormat = typeof formData?.get === "function" ? String(formData.get("response_format") ?? "json").trim() : "json";

  const rawBuf = Buffer.from(await file.arrayBuffer());
  if (!rawBuf.length) return createErrorResult(HTTP_STATUS.BAD_REQUEST, "A non-empty audio file is required");

  const url = resolveChatCompletionsUrl(cfg.baseUrl);
  const recognized = resolveOmniInputFormat(file);

  // Fast path: supported container and <= 10 MiB — probe duration only if > 2.5 MiB (180s voice note is typically < 1.5 MiB)
  const needsProbeOrTranscode = !recognized || rawBuf.length > MAX_SINGLE_INPUT_BYTES || rawBuf.length > 2.5 * 1024 * 1024;
  if (!needsProbeOrTranscode) {
    const dataUri = `data:${recognized.mimeType};base64,${rawBuf.toString("base64")}`;
    const single = await sendSingleAudioRequest({
      mode, url, headers: authHeaders, model, dataUri, format: recognized.format, language, userPrompt, signal,
    });
    if (!single.ok) return createErrorResult(single.status, single.error);
    return buildFinalResponse(single.text, responseFormat, single.language);
  }

  // Slow path: write temp file, probe duration, chunk > 180s or transcode unsupported/oversized container
  const workDir = path.join(tmpdir(), `toprouter-qwen-stt-${randomUUID()}`);
  await fs.mkdir(workDir, { recursive: true });
  try {
    const ext = (typeof file?.name === "string" && file.name.includes(".")) ? `.${file.name.split(".").pop().replace(/[^a-z0-9]/gi, "")}` : ".bin";
    const inputPath = path.join(workDir, `input${ext}`);
    await fs.writeFile(inputPath, rawBuf);

    const durationSeconds = await probeDurationSeconds(inputPath, signal);
    const segmentCount = durationSeconds && durationSeconds > CHUNK_SECONDS
      ? Math.ceil(durationSeconds / CHUNK_SECONDS)
      : 1;

    if (segmentCount > MAX_SEGMENT_COUNT) {
      return createErrorResult(HTTP_STATUS.BAD_REQUEST, `Audio duration (${Math.round(durationSeconds)}s) exceeds ${MAX_SEGMENT_COUNT} segments`);
    }

    if (segmentCount === 1) {
      if (recognized && rawBuf.length <= MAX_SINGLE_INPUT_BYTES) {
        const dataUri = `data:${recognized.mimeType};base64,${rawBuf.toString("base64")}`;
        const single = await sendSingleAudioRequest({
          mode, url, headers: authHeaders, model, dataUri, format: recognized.format, language, userPrompt, signal,
        });
        if (!single.ok) return createErrorResult(single.status, single.error);
        return buildFinalResponse(single.text, responseFormat, single.language);
      }

      const m4aPath = path.join(workDir, "converted.m4a");
      const conv = await runCmd("ffmpeg", ["-y", "-i", inputPath, ...CHUNK_AUDIO_ARGS, m4aPath], { signal, timeoutMs: 60000 });
      if (conv.code !== 0) return createErrorResult(HTTP_STATUS.BAD_REQUEST, `Audio transcoding failed (ffmpeg exit ${conv.code})`);
      const convBuf = await fs.readFile(m4aPath);
      const dataUri = `data:audio/mp4;base64,${convBuf.toString("base64")}`;
      const single = await sendSingleAudioRequest({
        mode, url, headers: authHeaders, model, dataUri, format: "m4a", language, userPrompt, signal,
      });
      if (!single.ok) return createErrorResult(single.status, single.error);
      return buildFinalResponse(single.text, responseFormat, single.language);
    }

    // Multi-segment parallel chunked transcription (exact Qwen Code TranscribeAudioInvocation behavior)
    const segmentLength = durationSeconds / segmentCount;
    const outcomes = new Array(segmentCount);
    let nextIdx = 0;
    const worker = async () => {
      while (!signal?.aborted) {
        const index = nextIdx++;
        if (index >= segmentCount) return;
        const startSec = index * segmentLength;
        const chunkPath = path.join(workDir, `chunk_${String(index + 1).padStart(4, "0")}.m4a`);
        try {
          const cut = await runCmd("ffmpeg", [
            "-y", "-ss", startSec.toFixed(3), "-t", segmentLength.toFixed(3), "-i", inputPath, ...CHUNK_AUDIO_ARGS, chunkPath,
          ], { signal, timeoutMs: 60000 });
          if (cut.code !== 0) {
            outcomes[index] = { ok: false, error: `ffmpeg exit ${cut.code}` };
            continue;
          }
          const chunkBytes = await fs.readFile(chunkPath);
          const dataUri = `data:audio/mp4;base64,${chunkBytes.toString("base64")}`;
          outcomes[index] = await sendSingleAudioRequest({
            mode, url, headers: authHeaders, model, dataUri, format: "m4a", language, userPrompt, signal,
          });
        } finally {
          await fs.rm(chunkPath, { force: true }).catch(() => {});
        }
      }
    };

    await Promise.all(Array.from({ length: Math.min(CHUNK_CONCURRENCY, segmentCount) }, worker));
    if (outcomes.every((o) => !o?.ok)) {
      const last = outcomes[outcomes.length - 1];
      return createErrorResult(last?.status || HTTP_STATUS.BAD_GATEWAY, last?.error || "All audio segments failed transcription");
    }

    const withHours = Math.round(durationSeconds) >= 3600;
    const lines = outcomes.map((o, idx) => {
      const range = `[${formatClock(idx * segmentLength, withHours)}-${formatClock(Math.min((idx + 1) * segmentLength, durationSeconds), withHours)}]`;
      return o?.ok && o.text ? `${range} ${o.text}` : "";
    }).filter(Boolean);

    return buildFinalResponse(lines.join("\n"), responseFormat, language || null);
  } finally {
    await fs.rm(workDir, { recursive: true, force: true }).catch(() => {});
  }
}

export async function transcribeQwenOmni({ cfg, file, model, authHeaders, formData, signal }) {
  return transcribeWithQwenEngine({ mode: "omni", cfg, file, model, authHeaders, formData, signal });
}

export async function transcribeQwenAsr({ cfg, file, model, authHeaders, formData, signal }) {
  return transcribeWithQwenEngine({ mode: "asr", cfg, file, model, authHeaders, formData, signal });
}
