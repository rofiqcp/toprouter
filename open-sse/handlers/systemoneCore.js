import { createErrorResult, parseUpstreamError, formatProviderError } from "../utils/error.js";
import { HTTP_STATUS, FETCH_CONNECT_TIMEOUT_MS } from "../config/runtimeConfig.js";
import { PROVIDER_MEDIA } from "../providers/index.js";
import { getModelMeta, getModelUpstreamId } from "../config/providerModels.js";




function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

/**
 * Validate System One request payload at the trust boundary.
 * Decision models (Clef, Jev, Drex) take `questions`; extraction models such as
 * Cloudflare `@cf/cloudflare/clairic` declare `payloadShape: "fields"` and take
 * `fields` instead. Unregistered custom models accept either map shape.
 */
export function validateSystemonePayload(body, provider, model, customPayloadShape = null) {
  if (!body || body.state === undefined || body.state === null) {
    return "Missing required field: state";
  }
  const meta = provider && model ? getModelMeta(provider, model) : null;
  const shape = customPayloadShape || meta?.payloadShape || (meta ? "questions" : null);
  if (shape === "fields") {
    if (!isPlainObject(body.fields)) {
      return "Missing required field: fields";
    }
    return null;
  }
  if (shape === "questions") {
    if (!isPlainObject(body.questions)) {
      return "Missing required field: questions";
    }
    return null;
  }
  if (!isPlainObject(body.questions) && !isPlainObject(body.fields)) {
    return "Missing required field: questions";
  }
  return null;
}

/**
 * Resolve the System One URL. A saved host override is joined with the registry
 * `path` (e.g. "/v1/systemone") without doubling a "/v1" or "/v1/systemone" the
 * user already included. Without `path`, the override is used as a full URL.
 */
export function buildSystemoneUrl(override, cfg) {
  const base = override?.trim();
  if (!base) return cfg?.baseUrl;
  if (!cfg?.path) return base;
  const host = base.replace(/\/+$/, "");
  const path = cfg.path.replace(/\/+$/, "");
  if (host.endsWith(path)) return host;
  const prefix = path.slice(0, path.lastIndexOf("/"));
  if (prefix && host.endsWith(prefix)) return host + path.slice(prefix.length);
  return host + path;
}

/**
 * Core System One (Jev) handler — native decision payload pass-through.
 * URL/headers come from the registry's systemoneConfig; body and JSON response
 * are forwarded untouched (decision models have no chat translation layer), except that
 * Cloudflare's { result } envelope is unwrapped.
 *
 * @returns {Promise<{ success: boolean, response: Response, usage?: object, status?: number, error?: string }>}
 */
export async function handleSystemoneCore({
  body,
  modelInfo,
  credentials,
  log,
  onRequestSuccess,
  signal,
  timeoutMs = FETCH_CONNECT_TIMEOUT_MS,
}) {
  const { provider, model, upstreamModelId: customUpstreamModelId, payloadShape: customPayloadShape } = modelInfo;
  const cfg = PROVIDER_MEDIA[provider]?.systemoneConfig;
  const registered = getModelMeta(provider, model)?.kind === "systemone";
  // Only trusted app-layer metadata from a saved custom model may extend
  // the Cloudflare model list. Unregistered caller-supplied IDs stay denied.
  const customRegistered = provider === "cloudflare-ai" && modelInfo.customSystemone === true &&
    typeof model === "string" && /^@cf\/[a-zA-Z0-9_-]+\/[a-zA-Z0-9_-]+(?:[.][a-zA-Z0-9_-]+)*$/.test(model);
  if (!cfg || (!registered && !customRegistered)) return createErrorResult(400, "Unsupported System One provider or model");
  let targetUrl = buildSystemoneUrl(provider === "ollama-local" ? credentials?.providerSpecificData?.baseUrl : null, cfg);
  if (!targetUrl) {
    return createErrorResult(
      HTTP_STATUS.BAD_REQUEST,
      `Provider '${provider}' does not support System One.`
    );
  }
  // Cloudflare-style endpoints embed the account and model in the path.
  if (targetUrl.includes("{accountId}")) {
    const accountId = credentials?.providerSpecificData?.accountId;
    if (typeof accountId !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(accountId)) {
      return createErrorResult(
        HTTP_STATUS.BAD_REQUEST,
        `Provider '${provider}' requires accountId in providerSpecificData.`
      );
    }
    targetUrl = targetUrl.replace("{accountId}", accountId);
  }
  if (targetUrl.includes("{model}")) {
    targetUrl = targetUrl.replace(/\{model\}/g, model);
  }

  try {
    const parsed = new URL(targetUrl);
    if (!["http:", "https:"].includes(parsed.protocol) || parsed.username || parsed.password || parsed.hash || parsed.search || (provider !== "ollama-local" && parsed.protocol !== "https:")) throw Error("invalid endpoint");
  } catch { return createErrorResult(400, "Invalid System One endpoint"); }
  // Validate input at the trust boundary.
  const payloadError = validateSystemonePayload(body, provider, model, customPayloadShape);
  if (payloadError) {
    return createErrorResult(HTTP_STATUS.BAD_REQUEST, payloadError);
  }

  // noAuth free lanes carry accessToken "public" from the credential stub.
  const token = provider === "ollama-local" ? credentials?.apiKey : (credentials?.apiKey || credentials?.accessToken);
  if (provider !== "ollama-local" && (!token || token === "public")) return createErrorResult(401, "Provider API key required");
  const headers = {
    "Content-Type": "application/json",
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(cfg.headers || {}),
  };
  // Cloudflare validates the body model as a short selector (e.g. "clef", "clef-omni", "clairic"), not the full id.
  const customSelector = typeof customUpstreamModelId === "string" && customUpstreamModelId.trim()
    ? customUpstreamModelId.trim()
    : null;
  const requestBody = { ...body, model: customSelector || getModelUpstreamId(provider, model) || model };

  log?.debug?.("SYSTEMONE", `${provider.toUpperCase()} | ${model}`);

  let providerResponse;
  try {
    providerResponse = await fetch(targetUrl, {
      method: "POST",
      redirect: "error",
      headers,
      body: JSON.stringify(requestBody),
      ...(typeof AbortSignal?.timeout === "function"
        ? { signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]) : AbortSignal.timeout(timeoutMs) }
        : {}),
    });
  } catch (error) {
    const errMsg = formatProviderError(error, provider, model, HTTP_STATUS.BAD_GATEWAY);
    log?.debug?.("SYSTEMONE", `Fetch error: ${errMsg}`);
    return createErrorResult(HTTP_STATUS.BAD_GATEWAY, errMsg);
  }

  if (!providerResponse.ok) {
    const { statusCode, message } = await parseUpstreamError(providerResponse);
    const errMsg = formatProviderError(new Error(message), provider, model, statusCode);
    log?.debug?.("SYSTEMONE", `Provider error: ${errMsg}`);
    return createErrorResult(statusCode, errMsg);
  }

  let responseBody;
  try {
    responseBody = await providerResponse.json();
  } catch {
    return createErrorResult(HTTP_STATUS.BAD_GATEWAY, `Invalid JSON response from ${provider}`);
  }

  // Cloudflare's REST API wraps the answer as { result: {...}, success, errors, messages }.
  // Callers speak System One, so hand them the inner result like any other provider's.
  if (responseBody?.result && typeof responseBody.result === "object" && !responseBody.answers && !responseBody.fields) {
    responseBody = responseBody.result;
  }

  if (onRequestSuccess) await onRequestSuccess();

  const usage = responseBody?.usage;
  return {
    success: true,
    usage: usage
      ? { prompt_tokens: usage.input_tokens || 0, completion_tokens: usage.output_tokens || 0 }
      : null,
    response: new Response(JSON.stringify(responseBody), {
      headers: {
        "Content-Type": "application/json",
        "Access-Control-Allow-Origin": "*",
      },
    }),
  };
}
