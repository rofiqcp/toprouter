import { withRequestAdmission } from "../services/requestAdmission.js";
import { claimAccountCircuit, settleAccountCircuit } from "@/lib/db/repos/accountCircuitRepo.js";
import { resolveSmartChoice, smartSessionOptions } from "../services/systemoneRouter.js";
import { enforceKeyTarget } from "../services/keyPolicy.js";
import { getKeyAccessContext, enforceKeyAccess } from "../services/keyAccess.js";
import "open-sse/index.js";
import { randomUUID } from "node:crypto";

import {
  getProviderCredentials,
  markAccountUnavailable,
  clearAccountError,
  extractApiKey,
  isValidApiKey,
} from "../services/auth.js";
import { handleAntigravityQuotaError, clearAntigravityStrikes } from "../services/antigravityQuota.js";
import { getSettings } from "@/lib/localDb";
import { getModelInfo, getComboModels } from "../services/model.js";
import { handleChatCore } from "open-sse/handlers/chatCore.js";
import { DEFAULT_HEADROOM_URL } from "@/lib/headroom/detect";
import { getTransform as getPxpipeTransform } from "@/lib/pxpipe/loader.js";
import { appendPxpipeEvent } from "@/lib/pxpipe/events.js";
import { errorResponse, unavailableResponse } from "open-sse/utils/error.js";
import { classifyClaudeError } from "open-sse/utils/claudeCloaking.js";
import { handleComboChat, handleFusionChat } from "open-sse/services/combo.js";
import { handleBypassRequest } from "open-sse/utils/bypassHandler.js";
import { HTTP_STATUS } from "open-sse/config/runtimeConfig.js";
import { isUnofficialAntigravityProxyEnabled } from "open-sse/providers/shared.js";
import { detectFormatByEndpoint } from "open-sse/translator/formats.js";
import * as log from "../utils/logger.js";
import { updateProviderCredentials, checkAndRefreshToken } from "../services/tokenRefresh.js";
import { getProjectIdForConnection } from "open-sse/services/projectId.js";
import { stripModelContextMarker } from "open-sse/utils/modelMarkers.js";
import { saveRequestDetail } from "@/lib/usageDb.js";
import { traceSnapshot } from "@/lib/observability/trace.js";
import { createRetryBudget, beginAttempt, isBudgetExhausted, budgetResponse, recordOutcome } from "../services/intelligentRouting.js";
import { withComboConcurrency } from "../services/comboConcurrency.js";
import { detectClientTool } from "open-sse/utils/clientDetector.js";
import { CLAUDE_COMPACT_HEADER, CLAUDE_COMPACT_TRIGGERS, isValidClaudeCompactModel } from "@/shared/constants/cliTools.js";

function getClaudeCompactModel({ headers, endpoint }, body) {
  const model = headers?.[CLAUDE_COMPACT_HEADER];
  if (!model || !isValidClaudeCompactModel(model)) return null;
  if (!/^\/(?:api\/)?v1\/(?:v1\/)?messages\/?$/.test(endpoint)) return null;
  if (detectClientTool(headers, body) !== "claude") return null;
  if (!CLAUDE_COMPACT_TRIGGERS.includes(headers["x-claude-code-compaction"])) return null;
  const requestClass = headers["x-claude-code-request-class"];
  if (requestClass && requestClass !== "compaction") return null;
  return model.trim();
}

/**
 * Handle chat completion request
 * Supports: OpenAI, Claude, Gemini, OpenAI Responses API formats
 * Format detection and translation handled by translator
 */
export async function handleChat(request, clientRawRequest = null) {
  return withRequestAdmission(request, scoped=>handleChatAdmitted(scoped, clientRawRequest));
}

async function handleChatAdmitted(request, clientRawRequest = null) {
  let body;
  try {
    body = await request.json();
  } catch {
    log.warn("CHAT", "Invalid JSON body");
    return errorResponse(HTTP_STATUS.BAD_REQUEST, "Invalid JSON body");
  }

  // Build clientRawRequest for logging (if not provided)
  if (!clientRawRequest) {
    const url = new URL(request.url);
    clientRawRequest = {
      endpoint: url.pathname,
      // Snapshot before model markers, alias, or middleware mutate body in-place.
      body: process.env.ENABLE_TRACE_INSPECTION === "true" ? traceSnapshot(body) : body,
      headers: Object.fromEntries(request.headers.entries())
    };
  }
  // Claude Code marks a 1M-context request as `<model>[1m]`; the marker matches
  // no combo, alias or provider/model pair, so it must not reach resolution.
  // The capability travels in the anthropic-beta header, forwarded as-is.
  const { model: originalModel, contextMarker: originalMarker } = stripModelContextMarker(body.model);
  if (originalMarker) body.model = originalModel;

  const compactModel = getClaudeCompactModel(clientRawRequest, body);
  // This per-client preference is private to the gateway, including on normal turns.
  if (clientRawRequest.headers?.[CLAUDE_COMPACT_HEADER] !== undefined) {
    const headers = { ...clientRawRequest.headers };
    delete headers[CLAUDE_COMPACT_HEADER];
    clientRawRequest = { ...clientRawRequest, headers };
  }

  // Request summary is emitted as the unified "▶" line in chatCore (has fmt/thinking/account)

  // Log API key (masked)
  const authHeader = request.headers.get("Authorization");
  const apiKey = extractApiKey(request);
  if (authHeader && apiKey) {
    const masked = log.maskKey(apiKey);
    log.debug("AUTH", `API Key: ${masked}`);
  } else {
    log.debug("AUTH", "No API key provided (local mode)");
  }

  // Enforce API key if enabled in settings
  const settings = await getSettings();
  if (settings.requireApiKey) {
    if (!apiKey) {
      log.warn("AUTH", "Missing API key (requireApiKey=true)");
      return errorResponse(HTTP_STATUS.UNAUTHORIZED, "Missing API key");
    }
    const valid = await isValidApiKey(apiKey);
    if (!valid) {
      log.warn("AUTH", "Invalid API key (requireApiKey=true)");
      return errorResponse(HTTP_STATUS.UNAUTHORIZED, "Invalid API key");
    }
  }

  if (!originalModel) {
    log.warn("CHAT", "Missing model");
    return errorResponse(HTTP_STATUS.BAD_REQUEST, "Missing model");
  }

  // TopRouter key policy (expiry/allowlist) and per-key model/provider access
  // control: both targets must be authorized before bypass, combo expansion or
  // credential lookup.
  const policyError = await enforceKeyTarget(request, originalModel);
  if (policyError) return policyError;
  const keyAccess = await getKeyAccessContext(request);
  const keyAccessDenied = await enforceKeyAccess(keyAccess, originalModel);
  if (keyAccessDenied) return keyAccessDenied;

  const { model: modelStr, contextMarker } = compactModel
    ? stripModelContextMarker(compactModel)
    : { model: originalModel, contextMarker: originalMarker };
  if (modelStr !== originalModel) {
    const compactPolicyError = await enforceKeyTarget(request, modelStr);
    if (compactPolicyError) return compactPolicyError;
    const compactDenied = await enforceKeyAccess(keyAccess, modelStr);
    if (compactDenied) return compactDenied;
    body.model = modelStr;
  }

  // Bypass naming/warmup requests before combo rotation to avoid wasting rotation slots
  const userAgent = request?.headers?.get("user-agent") || "";
  const bypassResponse = handleBypassRequest(body, modelStr, userAgent, !!settings.ccFilterNaming);
  if (bypassResponse) return bypassResponse.response || bypassResponse;

  // An explicitly selected model or Combo never opts into a global model pool.

  // One parent trace represents the original client request. It is passed
  // out-of-band, never added to the model payload dispatched to providers.
  const routeGroup = { parentTraceId: "group_" + randomUUID(), comboName: modelStr,
    strategy: "direct", counter: 0, retryBudget: createRetryBudget(),
    routingEvents: [] };
  // Check if model is a combo (has multiple models with fallback)
  const comboModels = await getComboModels(modelStr);
  if (comboModels) {
    // Check for combo-specific strategy first, fallback to global
    const comboStrategies = settings.comboStrategies || {};
    const comboSpecificStrategy = comboStrategies[modelStr]?.fallbackStrategy;
    const comboStrategy = comboSpecificStrategy || settings.comboStrategy || "fallback";
    routeGroup.strategy = comboStrategy;
    // Only models explicitly saved in this Combo can be dispatched.
    const allowedModels = [...comboModels];

    if (comboStrategy === "fusion") {
      log.info("CHAT", `Combo "${modelStr}" with ${comboModels.length} models (strategy: fusion)`);
      return withComboConcurrency({
        comboName: modelStr,
        policy: comboStrategies[modelStr]?.concurrency,
        signal: request?.signal,
        requestId: routeGroup.parentTraceId,
        log,
        run: signal => handleFusionChat({
          body,
          models: comboModels,
          handleSingleModel: (b, m, isPanel) => {
            let cleanRawReq = clientRawRequest;
            if (isPanel && clientRawRequest) {
              const { tools, tool_choice, ...cleanBody } = clientRawRequest.body || {};
              cleanRawReq = { ...clientRawRequest, body: cleanBody };
            }
            return handleSingleModelChat(b, m, cleanRawReq, {url:request.url,headers:request.headers,signal}, apiKey, routeGroup);
          },
          log,
          comboName: modelStr,
          judgeModel: comboStrategies[modelStr]?.judgeModel,
          tuning: comboStrategies[modelStr]?.fusionTuning,
          cooldownPolicy: settings.comboModelCooldownPolicy,
        }),
      });
    }

    const comboStickyLimit = settings.comboStickyRoundRobinLimit;
    log.info("CHAT", `Combo "${modelStr}" with ${allowedModels.length} allowed models (strategy: ${comboStrategy}, sticky: ${comboStickyLimit})`);
    return withComboConcurrency({
      comboName: modelStr,
      policy: comboStrategies[modelStr]?.concurrency,
      signal: request?.signal,
      requestId: routeGroup.parentTraceId,
      log,
      run: signal => handleComboChat({
        body,
        models: allowedModels,
        handleSingleModel: (b, m) => handleSingleModelChat(b, m, clientRawRequest, {url:request.url,headers:request.headers,signal}, apiKey, routeGroup),
        log,
        comboName: modelStr,
        comboStrategy,
        ...smartSessionOptions(request, body, apiKey, comboStrategies[modelStr]?.smartRouting),
        resolveSmart: (requestBody, models) => resolveSmartChoice({body:requestBody,models,policy:comboStrategies[modelStr]?.smartRouting,signal,log,apiKey,request}),
        comboStickyLimit,
        retryBudget: routeGroup.retryBudget,
        routingGroup: routeGroup,
        cooldownPolicy: settings.comboModelCooldownPolicy,
      }),
    });
  }

  // Strict direct routing: never substitute a different model implicitly.

  return handleSingleModelChat(body, modelStr, clientRawRequest, request, apiKey, routeGroup);
}

function saveEarlyChatFailure({ provider = "unknown", model, body, status, error, startedAt, routeGroup }) {
  saveRequestDetail({
    provider,
    model: model || body?.model || "unknown",
    timestamp: new Date().toISOString(),
    latency: { ttft: 0, total: Math.max(0, Date.now() - startedAt) },
    tokens: { prompt_tokens: 0, completion_tokens: 0 },
    request: body || {},
    providerRequest: null,
    providerResponse: null,
    response: { error, status, thinking: null },
    routeGroup: routeGroup ? { parentTraceId: routeGroup.parentTraceId,
      comboName: routeGroup.comboName, strategy: routeGroup.strategy,
      attemptIndex: ++routeGroup.counter } : undefined,
    status: "error",
  }).catch(() => {});
}

/**
 * Handle single model chat request
 */
async function handleSingleModelChat(body, modelStr, clientRawRequest = null, request = null, apiKey = null, routeGroup = null) {
  if (!routeGroup) routeGroup = { parentTraceId: "group_" + randomUUID(),
    comboName: modelStr, strategy: "direct", counter: 0, retryBudget: createRetryBudget(),
    routingEvents: [] };
  const requestStartedAt = Date.now();
  const modelInfo = await getModelInfo(modelStr);

  // If provider is null, this might be a combo name - check and handle
  if (!modelInfo.provider) {
    const comboModels = await getComboModels(modelStr);
    if (comboModels) {
      const chatSettings = await getSettings();
      // Check for combo-specific strategy first, fallback to global
      const comboStrategies = chatSettings.comboStrategies || {};
      const comboSpecificStrategy = comboStrategies[modelStr]?.fallbackStrategy;
      const comboStrategy = comboSpecificStrategy || chatSettings.comboStrategy || "fallback";
      routeGroup.strategy = comboStrategy;
      // Nested Combo also honors only its own configured member list.
      const allowedModels = [...comboModels];

      if (comboStrategy === "fusion") {
        log.info("CHAT", `Combo "${modelStr}" with ${comboModels.length} models (strategy: fusion)`);
        return handleFusionChat({
          body,
          models: comboModels,
          handleSingleModel: (b, m, isPanel) => {
            let cleanRawReq = clientRawRequest;
            if (isPanel && clientRawRequest) {
              const { tools, tool_choice, ...cleanBody } = clientRawRequest.body || {};
              cleanRawReq = { ...clientRawRequest, body: cleanBody };
            }
            return handleSingleModelChat(b, m, cleanRawReq, request, apiKey, routeGroup);
          },
          log,
          comboName: modelStr,
          judgeModel: comboStrategies[modelStr]?.judgeModel,
          tuning: comboStrategies[modelStr]?.fusionTuning,
          cooldownPolicy: chatSettings.comboModelCooldownPolicy,
        });
      }

      const comboStickyLimit = chatSettings.comboStickyRoundRobinLimit;
      log.info("CHAT", `Combo "${modelStr}" with ${allowedModels.length} allowed models (strategy: ${comboStrategy}, sticky: ${comboStickyLimit})`);
      return handleComboChat({
        body,
        models: allowedModels,
        handleSingleModel: (b, m) => handleSingleModelChat(b, m, clientRawRequest, request, apiKey, routeGroup),
        log,
        comboName: modelStr,
        comboStrategy,
        ...smartSessionOptions(request, body, apiKey, comboStrategies[modelStr]?.smartRouting),
        resolveSmart: (requestBody, models) => resolveSmartChoice({body:requestBody,models,policy:comboStrategies[modelStr]?.smartRouting,signal:request?.signal,log,apiKey,request}),
        comboStickyLimit,
        retryBudget: routeGroup.retryBudget,
        routingGroup: routeGroup,
        cooldownPolicy: chatSettings.comboModelCooldownPolicy,
      });
    }
    log.warn("CHAT", "Invalid model format", { model: modelStr });
    saveEarlyChatFailure({
      model: modelStr,
      body,
      status: HTTP_STATUS.BAD_REQUEST,
      error: "Invalid model format",
      startedAt: requestStartedAt,
      routeGroup,
    });
    return errorResponse(HTTP_STATUS.BAD_REQUEST, "Invalid model format");
  }

  const { provider, model } = modelInfo;

  // Protect consumer Antigravity subscriptions from unsupported third-party
  // OAuth routing, including Combo/fallback and forwarded IDE requests.
  if (provider === "antigravity" && !isUnofficialAntigravityProxyEnabled()) {
    return errorResponse(HTTP_STATUS.FORBIDDEN, "Antigravity consumer OAuth routing is disabled to protect the Google account. Use the official Antigravity IDE or configure Gemini through a supported Google AI Studio / Gemini Enterprise API key.");
  }

  // Routing shown in the unified "▶" line (client model → provider/model)

  // Extract userAgent from request
  const userAgent = request?.headers?.get("user-agent") || "";

  // Try with available accounts (fallback on errors)
  const excludeConnectionIds = new Set();
  let lastError = null;
  let lastStatus = null;

  while (true) {
    const credentials = await getProviderCredentials(provider, excludeConnectionIds, model, { routingAudit: routeGroup });

    // All accounts unavailable
    if (!credentials || credentials.allRateLimited) {
      if (credentials?.allRateLimited) {
        const errorMsg = lastError || credentials.lastError || "Unavailable";
        const status = HTTP_STATUS.SERVICE_UNAVAILABLE;
        log.warn("CHAT", `[${provider}/${model}] ${errorMsg} (${credentials.retryAfterHuman})`);
        saveEarlyChatFailure({
          provider,
          model,
          body,
          status,
          error: `[${provider}/${model}] ${errorMsg}`,
          startedAt: requestStartedAt,
          routeGroup,
        });
        return unavailableResponse(status, `[${provider}/${model}] ${errorMsg}`, credentials.retryAfter, credentials.retryAfterHuman);
      }
      if (excludeConnectionIds.size === 0) {
        log.warn("AUTH", `No active credentials for provider: ${provider}`);
        saveEarlyChatFailure({
          provider,
          model,
          body,
          status: HTTP_STATUS.NOT_FOUND,
          error: `No active credentials for provider: ${provider}`,
          startedAt: requestStartedAt,
          routeGroup,
        });
        return errorResponse(HTTP_STATUS.NOT_FOUND, `No active credentials for provider: ${provider}`);
      }
      log.warn("CHAT", "No more accounts available", { provider });
      saveEarlyChatFailure({
        provider,
        model,
        body,
        status: lastStatus || HTTP_STATUS.SERVICE_UNAVAILABLE,
        error: lastError || "All accounts unavailable",
        startedAt: requestStartedAt,
        routeGroup,
      });
      return errorResponse(lastStatus || HTTP_STATUS.SERVICE_UNAVAILABLE, lastError || "All accounts unavailable");
    }

    // Account selection shown in the unified "▶" line (acc:...)
    const refreshedCredentials = await checkAndRefreshToken(provider, credentials);

    // Ensure real project ID is available for providers that need it (P0 fix: cold miss)
    if ((provider === "antigravity" || provider === "gemini-cli") && !refreshedCredentials.projectId) {
      const pid = await getProjectIdForConnection(credentials.connectionId, refreshedCredentials.accessToken, provider);
      if (pid) {
        refreshedCredentials.projectId = pid;
        // Persist to DB in background so subsequent requests have it immediately
        updateProviderCredentials(credentials.connectionId, { projectId: pid }).catch(() => { });
      }
    }

    // Enforce the original-request total provider attempt budget, not a per-model
    // retry count. Shadow defaults to nonblocking for existing client behavior.
    if (request?.signal?.aborted) return errorResponse(499, "Request aborted");
    const distributedCircuit = process.env.TOPROUTER_DISTRIBUTED_CIRCUIT_ENABLED === "true";
    let circuitLease = null;
    if (distributedCircuit) {
      const admission = await claimAccountCircuit(provider, model, credentials.connectionId);
      if (!admission.allowed) {
        excludeConnectionIds.add(credentials.connectionId);
        lastError = "Provider account circuit is open";
        lastStatus = 503;
        continue;
      }
      circuitLease = admission.lease;
    }
    const attempt = beginAttempt(routeGroup.retryBudget);
    if (!attempt.allowed) {
      await settleAccountCircuit(circuitLease,499);
      return budgetResponse(routeGroup.retryBudget);
    }
    let outcomeRecorded = false;
    const recordAttemptOutcome = (status, latencyMs, ttftMs) => {
      if (outcomeRecorded) return Promise.resolve();
      outcomeRecorded = true;
      recordOutcome({provider,model,connectionId:credentials.connectionId,status,latencyMs,ttftMs});
      return settleAccountCircuit(circuitLease,status).catch(() => log.warn("ROUTING","Circuit settlement failed"));
    };
    // Use shared chatCore
    const chatSettings = await getSettings();
    const { active, presets } = chatSettings.customPromptConfig || {};
    const promptPreset = chatSettings.customPromptEnabled && presets?.find(p => p.name === active);
    const providerThinking = (chatSettings.providerThinking || {})[provider] || null;
    let result;
    try { result = await handleChatCore({
      routeGroup,
      body: { ...body, model: `${provider}/${model}` },
      modelInfo: { provider, model },
      credentials: refreshedCredentials,
      log,
      clientRawRequest,
      connectionId: credentials.connectionId,
      userAgent,
      apiKey,
      ccFilterNaming: !!chatSettings.ccFilterNaming,
      rtkEnabled: !!chatSettings.rtkEnabled,
      customPromptEnabled: !!chatSettings.customPromptEnabled,
      customPrompt: promptPreset?.system ?? chatSettings.customPrompt ?? "",
      customPromptPairs: promptPreset?.pairs,
      reaAllowEnabled: !!chatSettings.reaAllowEnabled,
      headroomEnabled: !!chatSettings.headroomEnabled,
      headroomUrl: chatSettings.headroomUrl || DEFAULT_HEADROOM_URL,
      headroomCompressUserMessages: !!chatSettings.headroomCompressUserMessages,
      headroomTimeoutMs: chatSettings.headroomTimeoutMs,
      cavemanEnabled: !!chatSettings.cavemanEnabled,
      cavemanLevel: chatSettings.cavemanLevel || "full",
      ponytailEnabled: !!chatSettings.ponytailEnabled,
      ponytailLevel: chatSettings.ponytailLevel || "full",
      pxpipeEnabled: !!chatSettings.pxpipeEnabled,
      pxpipeMinChars: chatSettings.pxpipeMinChars,
      pxpipeTimeoutMs: chatSettings.pxpipeTimeoutMs,
      // Lazily warms the in-process module on first use; null when not installed (fail-open)
      pxpipeTransform: chatSettings.pxpipeEnabled ? await getPxpipeTransform() : null,
      onPxpipeEvent: appendPxpipeEvent,
      providerThinking,
      providerOverrides: chatSettings.providerOverrides?.[provider] || null,
      // Detect source format by endpoint + body
      sourceFormatOverride: request?.url ? detectFormatByEndpoint(new URL(request.url).pathname, body) : null,
      onCredentialsRefreshed: async (newCreds) => {
        await updateProviderCredentials(credentials.connectionId, {
          ...newCreds,
          existingProviderSpecificData: credentials.providerSpecificData,
          testStatus: "active"
        });
      },
      signal: request?.signal,
      onDisconnect: () => { void recordAttemptOutcome(499); },
      onRoutingFailed: ({ status }) => { void recordAttemptOutcome(status || 504, Date.now() - requestStartedAt); },
      onRoutingComplete: ({ latencyMs, ttftMs }) => { void recordAttemptOutcome(200, latencyMs, ttftMs); },
      onRequestSuccess: async () => {
        await clearAccountError(credentials.connectionId, credentials, model);
        // "Consecutive" strikes: a success clears the breaker for this pair.
        clearAntigravityStrikes(credentials.connectionId, model);
      }
    }); } catch (error) {
      await recordAttemptOutcome(request?.signal?.aborted ? 499 : 502, Date.now()-requestStartedAt);
      throw error;
    }

    if (result.success) {
      // Streaming outcomes are recorded at true stream completion, not at HTTP
      // 200 headers. Non-streaming responses are complete at this point.
      if (!(result.response.headers.get("content-type") || "").includes("text/event-stream")) {
        await recordAttemptOutcome(200, Date.now()-requestStartedAt);
      }
      return result.response;
    }
    const attemptStatus=result.status||result.response?.status||502;
    await recordAttemptOutcome(attemptStatus, Date.now()-requestStartedAt);
    if (attemptStatus===499 || request?.signal?.aborted) return result.response;

    // A request-scoped Claude failure (model-level 429, entitlement refusal,
    // transport error) belongs to this request. Rotating accounts or cooling
    // the credential down would evict a healthy connection.
    const claudeError = provider === "claude"
      ? classifyClaudeError(result.status, result.error, result.response?.headers)
      : null;
    if (claudeError?.requestScoped) return result.response;

    // Antigravity 409/429: refresh live quota to get exact resetAt before locking
    let quotaResetMs = null;
    let resetsAtMs = result.resetsAtMs || claudeError?.resetsAtMs;
    if (provider === "antigravity" && (result.status === 409 || result.status === 429)) {
      quotaResetMs = await handleAntigravityQuotaError(
        credentials.connectionId, result.status, model,
        refreshedCredentials.accessToken, credentials.providerSpecificData
      );
      if (quotaResetMs) resetsAtMs = quotaResetMs;
    }

    // Exhausted Antigravity model is blocked only in RAM cache until upstream resetAt.
    // Do not persist a modelLock_* for this path.
    const shouldFallback = provider === "antigravity" && quotaResetMs
      ? true
      : (await markAccountUnavailable(credentials.connectionId, result.status, result.error, provider, model, resetsAtMs)).shouldFallback;

    if (shouldFallback) {
      log.warn("FALLBACK", `⇄ ACC:${credentials.connectionName} UNAVAILABLE (${result.status}) → NEXT ACCOUNT`);
      excludeConnectionIds.add(credentials.connectionId);
      lastError = result.error;
      lastStatus = result.status;
      if (isBudgetExhausted(routeGroup.retryBudget)) return budgetResponse(routeGroup.retryBudget);
      continue;
    }

    return result.response;
  }
}
