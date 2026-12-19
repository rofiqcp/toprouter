import {
  extractApiKey, isValidApiKey,
  getProviderCredentials, markAccountUnavailable, clearAccountError,
} from "../services/auth.js";
import * as localDb from "@/lib/localDb";
import * as modelService from "../services/model.js";
const { getSettings, getCustomModels } = localDb;
import { withRequestAdmission } from "../services/requestAdmission.js";
import { enforceKeyTarget } from "../services/keyPolicy.js";
import { getKeyAccessContext, enforceKeyAccessResolved } from "../services/keyAccess.js";
import { handleSttCore } from "open-sse/handlers/sttCore.js";
import { errorResponse, unavailableResponse } from "open-sse/utils/error.js";
import { HTTP_STATUS } from "open-sse/config/runtimeConfig.js";
import { AI_PROVIDERS } from "@/shared/constants/providers";
import * as log from "../utils/logger.js";
import { checkAndRefreshToken } from "../services/tokenRefresh.js";
import { resolveConnectionProxyConfig } from "@/lib/network/connectionProxy.js";

// Providers requiring credentials for STT
const CREDENTIALED_PROVIDERS = new Set(
  Object.entries(AI_PROVIDERS)
    .filter(([, p]) => p.serviceKinds?.includes("stt") && !p.noAuth && p.sttConfig?.authType !== "none")
    .map(([id]) => id)
);

async function resolveCustomModelTransport(provider, model) {
  try {
    const customModels = await getCustomModels();
    const hit = customModels.find((c) => c && c.type === "stt"
      && c.providerAlias === provider && c.id === model
      && typeof c.transport === "string" && c.transport.trim());
    return hit ? hit.transport.trim() : null;
  } catch {
    return null;
  }
}

// Expand a single model string or nested STT combo into ordered { provider, model, raw } targets.
async function lookupComboModels(modelStr) {
  if (!modelStr || modelStr.includes("/")) return null;
  if (typeof modelService.getComboModels === "function") {
    try {
      const list = await modelService.getComboModels(modelStr);
      if (Array.isArray(list) && list.length > 0) return list;
    } catch { /* fallback below */ }
  }
  if (typeof localDb.getComboByName === "function") {
    try {
      const combo = await localDb.getComboByName(modelStr);
      if (Array.isArray(combo?.models) && combo.models.length > 0) return combo.models;
    } catch { /* ignore */ }
  }
  return null;
}

async function resolveSttTargets(modelStr, depth = 0, visited = new Set()) {
  if (!modelStr || depth > 4) return [];
  let info = await modelService.getModelInfo(modelStr);

  if (!info?.provider) {
    const comboModels = await lookupComboModels(modelStr);
    if (comboModels && comboModels.length > 0) {
      if (visited.has(modelStr)) return [];
      visited.add(modelStr);
      const expanded = [];
      for (const entry of comboModels) {
        const modelId = typeof entry === "string" ? entry : entry?.model;
        if (!modelId) continue;
        expanded.push(...(await resolveSttTargets(modelId, depth + 1, new Set(visited))));
      }
      return expanded;
    }
    return [];
  }

  // Bare whisper-1 fallback: when OpenAI has no active credentials, use Groq Whisper if connected.
  if (!modelStr.includes("/") && info.provider === "openai" && /^whisper/i.test(info.model || "") && typeof localDb.getProviderConnections === "function") {
    try {
      const oaiConns = await localDb.getProviderConnections({ provider: "openai", isActive: true });
      if (Array.isArray(oaiConns) && oaiConns.length === 0) {
        const groqConns = await localDb.getProviderConnections({ provider: "groq", isActive: true });
        if (Array.isArray(groqConns) && groqConns.length > 0) {
          info = { provider: "groq", model: info.model === "whisper-1" ? "whisper-large-v3-turbo" : info.model };
        }
      }
    } catch { /* ignore DB lookup error in unit tests */ }
  }
  return [{ provider: info.provider, model: info.model, raw: modelStr }];
}

// Codex transcription rejects language/prompt/temperature and non-(json|text) formats.
// When Codex is used as a fallback leg inside an STT combo, sanitize formData so standard
// Whisper/OpenAI clients passing language=id can still fail over cleanly to Codex.
function buildCodexComboFormData(formData) {
  const clean = new FormData();
  const file = formData.get("file");
  if (file) clean.set("file", file);
  const model = formData.get("model");
  if (model) clean.set("model", model);
  const fmt = String(formData.get("response_format") || "").trim().toLowerCase();
  if (fmt === "text" || fmt === "json") clean.set("response_format", fmt);
  return clean;
}

async function executeSingleSttTarget({ provider, model, formData, request, isComboFallback }) {
  if (provider === "codex" && model !== "transcribe") {
    return { ok: false, response: errorResponse(400, "Use model cx/transcribe for Codex STT"), status: 400, error: "Use model cx/transcribe for Codex STT" };
  }

  const effectiveFormData = (isComboFallback && provider === "codex")
    ? buildCodexComboFormData(formData)
    : formData;

  const modelTransport = await resolveCustomModelTransport(provider, model);

  if (!CREDENTIALED_PROVIDERS.has(provider)) {
    const result = await handleSttCore({
      provider, model, formData: effectiveFormData,
      sttConfig: AI_PROVIDERS[provider]?.sttConfig, transport: modelTransport, signal: request.signal,
    });
    if (result.success) return { ok: true, response: result.response };
    const status = result.status || HTTP_STATUS.BAD_GATEWAY;
    const err = result.error || "STT failed";
    return { ok: false, status, error: err, response: errorResponse(status, err) };
  }

  const excludeConnectionIds = new Set();
  const isXai = provider === "xai";
  let lastError = null;
  let lastStatus = null;

  while (true) {
    let credentials = isXai
      ? await getProviderCredentials(provider, excludeConnectionIds, model, { authType: "apikey" })
      : await getProviderCredentials(provider, excludeConnectionIds, model);

    if (!credentials || credentials.allRateLimited) {
      if (credentials?.allRateLimited) {
        const msg = lastError || credentials.lastError || "Unavailable";
        const status = lastStatus || Number(credentials.lastErrorCode) || HTTP_STATUS.SERVICE_UNAVAILABLE;
        return {
          ok: false, status, error: `[${provider}/${model}] ${msg}`,
          response: unavailableResponse(status, `[${provider}/${model}] ${msg}`, credentials.retryAfter, credentials.retryAfterHuman),
        };
      }
      if (excludeConnectionIds.size === 0) {
        return {
          ok: false, status: HTTP_STATUS.BAD_REQUEST, error: `No credentials for provider: ${provider}`,
          response: errorResponse(HTTP_STATUS.BAD_REQUEST, `No credentials for provider: ${provider}`),
        };
      }
      const status = lastStatus || HTTP_STATUS.SERVICE_UNAVAILABLE;
      const err = lastError || "All accounts unavailable";
      return { ok: false, status, error: err, response: errorResponse(status, err) };
    }

    log.info("AUTH", `\x1b[32mUsing ${provider} account: ${credentials.connectionName}\x1b[0m`);

    let result;
    try {
      const isCodex = provider === "codex";
      if (isCodex) credentials = await checkAndRefreshToken(provider, credentials);
      const proxyOptions = (isCodex || provider === "xai")
        ? await resolveConnectionProxyConfig(credentials._connection?.providerSpecificData || credentials.providerSpecificData)
        : undefined;
      const args = {
        provider, model, formData: effectiveFormData, credentials,
        sttConfig: AI_PROVIDERS[provider]?.sttConfig, transport: modelTransport,
        signal: request.signal, proxyOptions,
      };
      result = await handleSttCore(args);
      if (isCodex && result.status === 401 && credentials.refreshToken && !request.signal.aborted) {
        const previous = credentials.accessToken;
        credentials = await checkAndRefreshToken(provider, credentials, { force: true });
        if (credentials.accessToken !== previous) result = await handleSttCore({ ...args, credentials });
      }
      if (result.success) {
        if (isCodex) await clearAccountError(credentials.connectionId, credentials, model);
        return { ok: true, response: result.response };
      }
    } catch {
      return {
        ok: false, status: HTTP_STATUS.BAD_GATEWAY, error: "STT credential or transport failure",
        response: errorResponse(HTTP_STATUS.BAD_GATEWAY, "STT credential or transport failure"),
      };
    }

    if (request.signal.aborted) {
      return { ok: false, status: 504, error: "Transcription cancelled", response: errorResponse(504, "Transcription cancelled") };
    }
    if ((provider === "codex" && [400, 413, 504].includes(result.status)) || (provider === "xai" && [400, 413, 415, 422, 504].includes(result.status))) {
      return { ok: false, status: result.status, error: result.error, response: result.response || errorResponse(result.status, result.error) };
    }

    const { shouldFallback } = await markAccountUnavailable(credentials.connectionId, result.status, result.error, provider, model);
    if (shouldFallback) {
      excludeConnectionIds.add(credentials.connectionId);
      lastError = result.error;
      lastStatus = result.status;
      continue;
    }
    return { ok: false, status: result.status, error: result.error, response: result.response || errorResponse(result.status, result.error) };
  }
}

export async function handleStt(request) {
  return withRequestAdmission(request, scoped => handleSttAdmitted(scoped));
}

async function handleSttAdmitted(request) {
  let formData;
  try {
    formData = await request.formData();
  } catch {
    return errorResponse(HTTP_STATUS.BAD_REQUEST, "Invalid multipart form data");
  }

  const modelStr = formData.get("model");
  log.request("POST", `/v1/audio/transcriptions | ${modelStr}`);

  const settings = await getSettings();
  if (settings.requireApiKey) {
    const apiKey = extractApiKey(request);
    if (!apiKey) return errorResponse(HTTP_STATUS.UNAUTHORIZED, "Missing API key");
    const valid = await isValidApiKey(apiKey);
    if (!valid) return errorResponse(HTTP_STATUS.UNAUTHORIZED, "Invalid API key");
  }

  if (!modelStr) return errorResponse(HTTP_STATUS.BAD_REQUEST, "Missing model");
  if (!formData.get("file")) return errorResponse(HTTP_STATUS.BAD_REQUEST, "Missing required field: file");

  const targets = await resolveSttTargets(String(modelStr));
  if (targets.length === 0) return errorResponse(HTTP_STATUS.BAD_REQUEST, "Invalid model format");

  const policyError = await enforceKeyTarget(request, modelStr);
  if (policyError) return policyError;

  const accessCtx = await getKeyAccessContext(request);
  const isCombo = targets.length > 1 || targets[0].raw !== String(modelStr);
  if (!isCombo) {
    const keyAccessDenied = await enforceKeyAccessResolved(accessCtx, modelStr, targets[0].provider, targets[0].model);
    if (keyAccessDenied) return keyAccessDenied;
  }

  let lastFailure = null;
  for (let i = 0; i < targets.length; i++) {
    const target = targets[i];
    if (isCombo) {
      const denied = await enforceKeyAccessResolved(accessCtx, `${target.provider}/${target.model}`, target.provider, target.model);
      if (denied) {
        lastFailure = { response: denied, status: 403, error: "Access denied" };
        continue;
      }
    }
    log.info("ROUTING", `STT${isCombo ? ` [${modelStr} #${i + 1}/${targets.length}]` : ""} -> Provider: ${target.provider}, Model: ${target.model}`);
    const outcome = await executeSingleSttTarget({
      provider: target.provider,
      model: target.model,
      formData,
      request,
      isComboFallback: isCombo,
    });
    if (outcome.ok) return outcome.response;
    lastFailure = outcome;
    if (request.signal.aborted) break;
    if (isCombo && i + 1 < targets.length) {
      log.warn("STT", `Combo ${modelStr} leg ${target.provider}/${target.model} failed (${outcome.status}: ${outcome.error}); trying next leg`);
    }
  }

  return lastFailure?.response || errorResponse(lastFailure?.status || HTTP_STATUS.BAD_GATEWAY, lastFailure?.error || "STT failed");
}
