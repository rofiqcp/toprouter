"use client";

import { OAUTH_RECONNECT_PROVIDERS } from "@/shared/constants/oauthReconnect.js";
import { fetchDashboardSettings } from "@/shared/utils/fetchDashboardSettings";
import { useState, useEffect, useCallback, useRef } from "react";
import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
import Image from "next/image";
import { getProviderIconSrc, markProviderIconMissing } from "@/shared/utils/providerIcon";
import { Card, Button, Badge, Input, Modal, CardSkeleton, OAuthModal, KiroOAuthWrapper, CursorAuthModal, XiaomiMimoAuthModal, IFlowCookieModal, GitLabAuthModal, Toggle, Select, EditConnectionModal, NoAuthProxyCard, ConfirmModal } from "@/shared/components";
import { OAUTH_PROVIDERS, APIKEY_PROVIDERS, FREE_PROVIDERS, FREE_TIER_PROVIDERS, WEB_COOKIE_PROVIDERS, getProviderAlias, isOpenAICompatibleProvider, isAnthropicCompatibleProvider, AI_PROVIDERS } from "@/shared/constants/providers";
import { getModelsByProviderId, getModelKind } from "@/shared/constants/models";
import { getThinkingLevels } from "open-sse/providers/thinkingLevels.js";
import { useCopyToClipboard } from "@/shared/hooks/useCopyToClipboard";
import { useModelCaps } from "@/shared/hooks/useModelCaps";
import { translate } from "@/i18n/runtime";
import { fetchSuggestedModels } from "@/shared/utils/providerModelsFetcher";
import { reportedTokenLimits } from "open-sse/providers/tokenLimits.js";
import { getProviderCustomModelRows } from "@/shared/utils/providerCustomModels";
import { clearModelTestState, inferCatalogModelKind, loadModelTestState, normalizeModelTestResult, saveModelTestState, sortModelIdsByTestResult } from "@/shared/utils/modelTestResult";
import ModelRow from "./ModelRow";
import { connectionTestOutcome } from "@/shared/utils/providerTestOutcome";
import CustomConfigCard from "./CustomConfigCard";
import PassthroughModelsSection from "./PassthroughModelsSection";
import CompatibleModelsSection from "./CompatibleModelsSection";
import ConnectionRow from "./ConnectionRow";
import AutoPingScheduleModal from "./AutoPingScheduleModal";
import MinimaxLeaseButton, { MCODE_LEASE_PROVIDERS } from "../components/MinimaxLeaseButton.js";
import { getScheduleSlotLabels } from "@/shared/services/quotaPingSchedule";
import AddApiKeyModal from "./AddApiKeyModal";
import EditCompatibleNodeModal from "./EditCompatibleNodeModal";
import AddCustomModelModal from "./AddCustomModelModal";
import BulkImportCodexModal from "./BulkImportCodexModal";
import BulkImportGrokCliModal from "./BulkImportGrokCliModal";
import QwenOAuthModal from "@/shared/components/QwenOAuthModal";
import CodebuddyOAuthModal from "@/shared/components/CodebuddyOAuthModal";
import { matchesProviderConnection } from "../utils";

const ONE_BY_ONE_DELAY_MS = 1000;

const AUTO_PING_SETTINGS_KEYS = {
  claude: "claudeAutoPing",
  codex: "codexAutoPing",
};

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const RECONNECT_UNSUPPORTED_PROVIDERS = new Set(["kiro", "cursor", "zed", "gitlab", "codex", "xai", "trae", "windsurf", "xiaomi-mimo"]);

export default function ProviderDetailPage() {
  const params = useParams();
  const router = useRouter();
  const providerId = params.id;
  const { getCaps } = useModelCaps();
  const [connections, setConnections] = useState([]);
  const [loading, setLoading] = useState(true);
  const [providerNode, setProviderNode] = useState(null);
  const [proxyPools, setProxyPools] = useState([]);
  const [showOAuthModal, setShowOAuthModal] = useState(false);
  const [reconnectConnectionId, setReconnectConnectionId] = useState(null);
  const [connectionsLoadError, setConnectionsLoadError] = useState("");
  const [showXiaomiMimoModal, setShowXiaomiMimoModal] = useState(false);
  const [showIFlowCookieModal, setShowIFlowCookieModal] = useState(false);
  const [showAddApiKeyModal, setShowAddApiKeyModal] = useState(false);
  const [addConnectionError, setAddConnectionError] = useState("");
  const [showBulkImportCodex, setShowBulkImportCodex] = useState(false);
  const [showBulkImportGrokCli, setShowBulkImportGrokCli] = useState(false);
  const [showEditModal, setShowEditModal] = useState(false);
  const [showEditNodeModal, setShowEditNodeModal] = useState(false);
  const [showBulkProxyModal, setShowBulkProxyModal] = useState(false);
  const [selectedConnection, setSelectedConnection] = useState(null);
  const [modelAliases, setModelAliases] = useState({});
  const [customModels, setCustomModels] = useState([]);
  const [headerImgError, setHeaderImgError] = useState(false);
  const [modelTestResults, setModelTestResults] = useState({});
  const [modelsTestError, setModelsTestError] = useState("");
  const [testingModelIds, setTestingModelIds] = useState(() => new Set());
  const [importingAllModels, setImportingAllModels] = useState(false);
  const [testingAllModels, setTestingAllModels] = useState(false);
  const [modelBatchSummary, setModelBatchSummary] = useState(null);
  const [modelSortOrder, setModelSortOrder] = useState([]);
  const [modelTestHydratedProvider, setModelTestHydratedProvider] = useState(null);
  const [testingAllProgress, setTestingAllProgress] = useState({ current: 0, total: 0 });
  const [showAddCustomModel, setShowAddCustomModel] = useState(false);
  const [selectedConnectionIds, setSelectedConnectionIds] = useState([]);
  const [bulkProxyPoolId, setBulkProxyPoolId] = useState("__none__");
  const [bulkUpdatingProxy, setBulkUpdatingProxy] = useState(false);
  const [providerStrategy, setProviderStrategy] = useState(null);
  const [providerStickyLimit, setProviderStickyLimit] = useState("");
  const [thinkingMode, setThinkingMode] = useState("auto");
  const [autoPing, setAutoPing] = useState({ enabled: false, connections: {}, schedules: {} });
  const [scheduleConnection, setScheduleConnection] = useState(null);
  const [suggestedModels, setSuggestedModels] = useState([]);
  const [liveModels, setLiveModels] = useState([]);
  // Live-catalog fetch warning/error (surfaced for zed only; cursor behavior unchanged).
  const [liveModelsError, setLiveModelsError] = useState(null);
  const [kiloFreeModels, setKiloFreeModels] = useState([]);
  const [disabledModelIds, setDisabledModelIds] = useState([]);
  const [confirmState, setConfirmState] = useState(null);
  const [showAgRiskModal, setShowAgRiskModal] = useState(false);
  const [oneByOneRunning, setOneByOneRunning] = useState(false);
  const [oneByOneStopping, setOneByOneStopping] = useState(false);
  const [oneByOneCurrentConnectionId, setOneByOneCurrentConnectionId] = useState(null);
  const [oneByOneResults, setOneByOneResults] = useState({});
  const [oneByOneSummary, setOneByOneSummary] = useState(null);
  const qwenOAuthPopupRef = useRef(null);
  const stopOneByOneRef = useRef(false);
  const { copied, copy } = useCopyToClipboard();

  const AG_RISK_STORAGE_KEY = "ag_risk_confirmed";

  const openOAuthConnection = () => {
    setShowOAuthModal(true);
  };

  const triggerOAuthConnection = () => {
    if (providerId === "qwen-cli") {
      try {
        const popup = window.open("about:blank", "qwen_subscription_oauth", "popup,width=540,height=700");
        if (popup) {
          popup.document.title = "Qwen Account Authorization";
          popup.document.body.textContent = "Opening Qwen authorization…";
        }
        qwenOAuthPopupRef.current = popup;
      } catch {
        qwenOAuthPopupRef.current = null;
      }
      openOAuthConnection();
      return;
    }
    if (providerId === "antigravity" && typeof window !== "undefined") {
      const confirmed = window.localStorage.getItem(AG_RISK_STORAGE_KEY) === "true";
      if (!confirmed) {
        setShowAgRiskModal(true);
        return;
      }
    }
    // Xiaomi Desktop: auto-import local credentials first, OAuth as fallback
    if (providerId === "xiaomi-mimo") {
      setShowXiaomiMimoModal(true);
      return;
    }
    if (isOAuth) {
      openOAuthConnection();
      return;
    }
    setAddConnectionError("");
    setShowAddApiKeyModal(true);
  };

  const triggerApiKeyConnection = () => {
    setAddConnectionError("");
    setShowAddApiKeyModal(true);
  };

  const triggerAddConnection = () => {
    if (isOAuth) {
      triggerOAuthConnection();
      return;
    }
    triggerApiKeyConnection();
  };

  const handleAgRiskConfirm = () => {
    if (typeof window !== "undefined") {
      window.localStorage.setItem(AG_RISK_STORAGE_KEY, "true");
    }
    setShowAgRiskModal(false);
    if (isOAuth) {
      openOAuthConnection();
      return;
    }
    triggerApiKeyConnection();
  };

  const providerInfo = providerNode
    ? {
        id: providerNode.id,
        name: providerNode.name || (providerNode.type === "anthropic-compatible" ? "Anthropic Compatible" : "OpenAI Compatible"),
        color: providerNode.type === "anthropic-compatible" ? "#D97757" : "#10A37F",
        textIcon: providerNode.type === "anthropic-compatible" ? "AC" : "OC",
        apiType: providerNode.apiType,
        baseUrl: providerNode.baseUrl,
        type: providerNode.type,
      }
    : (OAUTH_PROVIDERS[providerId] || APIKEY_PROVIDERS[providerId] || FREE_PROVIDERS[providerId] || FREE_TIER_PROVIDERS[providerId] || WEB_COOKIE_PROVIDERS[providerId]);
  const authModes = providerInfo?.authModes || [];
  const isOAuth = !!OAUTH_PROVIDERS[providerId] || !!FREE_PROVIDERS[providerId] || authModes.includes("oauth");
  const supportsApiKeyAuth = !!APIKEY_PROVIDERS[providerId] || authModes.includes("apikey");
  // Reconnect reuses the generic OAuthModal → /exchange or /poll. Providers with their own
  // login modal or a server-side proxy that saves the connection itself are not wired yet.
  const supportsReconnect = isOAuth && !RECONNECT_UNSUPPORTED_PROVIDERS.has(providerId);
  const isFreeNoAuth = !!FREE_PROVIDERS[providerId]?.noAuth;
  const staticModels = getModelsByProviderId(providerId);
  // For OpenCode, never fall back to stale built-in models if the live catalog is down.
  const models = providerId === "opencode"
    ? liveModels
    : (providerId === "cursor" || providerId === "zed") && liveModels.length > 0
      ? liveModels
      : staticModels;
  const providerAlias = getProviderAlias(providerId);
  
  const isOpenAICompatible = isOpenAICompatibleProvider(providerId);
  const isAnthropicCompatible = isAnthropicCompatibleProvider(providerId);
  const isCompatible = isOpenAICompatible || isAnthropicCompatible;
  const hasDualAuthModes = !isCompatible && isOAuth && supportsApiKeyAuth;
  const oauthConnectionLabel =
    providerId === "xai" ? "Grok Build OAuth"
    : providerId === "grok-cli" ? "Grok CLI Device Login"
    : providerId === "kimi" ? "Kimi Coding OAuth"
    : (providerId === "opencode-go" || providerId === "opencode-zen") ? "OpenCode Console Sign-in"
    : providerId === "opendesign-go" ? "OpenDesign Sign-in"
    : "OAuth";
  const apiKeyConnectionLabel =
    providerId === "xai" ? "xAI API Key"
    : providerId === "kimi" ? "Kimi API Key"
    : providerId === "qoder" ? "PAT"
    : "API Key";
  // Resolve suffix "(level)" for a model when a thinking level is picked and the model supports it.
  const resolveThinkingSuffix = (modelId) => {
    if (!thinkingMode || thinkingMode === "auto") return null;
    const levels = getThinkingLevels(providerId, modelId);
    return levels && levels.includes(thinkingMode) ? thinkingMode : null;
  };
  const providerStorageAlias = isCompatible ? providerId : providerAlias;

  // Union of levels across this provider's reasoning models — drives the level picker options.
  // Include custom models too (e.g. manually added gpt-5.6-sol → max).
  const providerThinkingLevels = (() => {
    const set = new Set();
    const seen = new Set();
    const addLevels = (modelId) => {
      if (!modelId || seen.has(modelId)) return;
      seen.add(modelId);
      const lv = getThinkingLevels(providerId, modelId);
      if (lv) lv.forEach((l) => { if (l !== "none") set.add(l); });
    };
    for (const m of models) addLevels(m.id);
    for (const m of kiloFreeModels) addLevels(m.id);
    for (const entry of customModels) {
      if (entry.providerAlias !== providerStorageAlias) continue;
      if ((entry.kind || entry.type || "llm") !== "llm") continue;
      addLevels(entry.id);
    }
    return set.size ? ["auto", ...[...set]] : null;
  })();
  const providerDisplayAlias = isCompatible
    ? (providerNode?.prefix || providerId)
    : providerAlias;

  useEffect(() => {
    let cancelled = false;
    loadModelTestState(providerStorageAlias).then((persisted) => {
      if (cancelled) return;
      setModelSortOrder(persisted.order);
      setModelTestResults(persisted.results);
      if (persisted.summary?.type === "test" || persisted.summary?.type === "test-progress") {
        setModelBatchSummary(persisted.summary);
      }
      if (persisted.loadError && Object.keys(persisted.results || {}).length === 0) {
        setModelsTestError(
          `Could not load saved model test results from database: ${persisted.loadError}`,
        );
      } else if (persisted.summary?.type === "test" && persisted.summary.failed > 0) {
        setModelsTestError(
          `${persisted.summary.failed} of ${persisted.summary.total} models failed the test.`,
        );
      } else if (persisted.summary?.type === "test-progress") {
        setModelsTestError(
          `Restored checkpoint after ${persisted.summary.completed}/${persisted.summary.total} model tests.`,
        );
      } else {
        setModelsTestError("");
      }
      setTestingModelIds(new Set());
      setTestingAllModels(false);
      setTestingAllProgress({ current: 0, total: 0 });
      setModelTestHydratedProvider(providerStorageAlias);
    });
    return () => {
      cancelled = true;
    };
  }, [providerStorageAlias]);

  const fetchDisabledModels = useCallback(async () => {
    try {
      const res = await fetch(`/api/models/disabled?providerAlias=${encodeURIComponent(providerStorageAlias)}`, { cache: "no-store" });
      const data = await res.json();
      if (res.ok) setDisabledModelIds(data.ids || []);
    } catch (error) {
      console.log("Error fetching disabled models:", error);
    }
  }, [providerStorageAlias]);

  const handleDisableModel = async (modelId) => {
    try {
      const res = await fetch("/api/models/disabled", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ providerAlias: providerStorageAlias, ids: [modelId] }),
      });
      if (res.ok) await fetchDisabledModels();
    } catch (error) {
      console.log("Error disabling model:", error);
    }
  };

  const handleEnableModel = async (modelId) => {
    try {
      const res = await fetch(`/api/models/disabled?providerAlias=${encodeURIComponent(providerStorageAlias)}&id=${encodeURIComponent(modelId)}`, { method: "DELETE" });
      if (res.ok) await fetchDisabledModels();
    } catch (error) {
      console.log("Error enabling model:", error);
    }
  };

  const handleDisableAll = async (ids) => {
    if (!ids.length) return;
    setConfirmState({
      title: "Disable All Models",
      message: `Disable all ${ids.length} model(s)?`,
      onConfirm: async () => {
        setConfirmState(null);
        try {
          const res = await fetch("/api/models/disabled", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ providerAlias: providerStorageAlias, ids }),
          });
          if (res.ok) await fetchDisabledModels();
        } catch (error) {
          console.log("Error disabling all models:", error);
        }
      }
    });
  };

  const handleEnableAll = async () => {
    try {
      const res = await fetch(`/api/models/disabled?providerAlias=${encodeURIComponent(providerStorageAlias)}`, { method: "DELETE" });
      if (res.ok) await fetchDisabledModels();
    } catch (error) {
      console.log("Error enabling all models:", error);
    }
  };

  // Define callbacks BEFORE the useEffect that uses them
  const fetchAliases = useCallback(async () => {
    try {
      const res = await fetch("/api/models/alias");
      const data = await res.json();
      if (res.ok) {
        setModelAliases(data.aliases || {});
      }
    } catch (error) {
      console.log("Error fetching aliases:", error);
    }
  }, []);

  const fetchCustomModels = useCallback(async () => {
    try {
      const res = await fetch("/api/models/custom", { cache: "no-store" });
      const data = await res.json();
      if (res.ok) {
        setCustomModels(data.models || []);
      }
    } catch (error) {
      console.log("Error fetching custom models:", error);
    }
  }, []);

  // Fetch free models from Kilo API for kilocode provider
  useEffect(() => {
    if (providerId !== "kilocode") return;
    fetch("/api/providers/kilo/free-models")
      .then((res) => res.json())
      .then((data) => { if (data.models?.length) setKiloFreeModels(data.models); })
      .catch(() => {});
  }, [providerId]);

  const latestLoad = useRef(0);
  const fetchConnections = useCallback(async () => {
    const generation = ++latestLoad.current;
    try {
      const [connectionsRes, nodesRes, proxyPoolsRes, settingsRes] = await Promise.all([
        fetch("/api/providers", { cache: "no-store", signal:AbortSignal.timeout(10000) }),
        fetch("/api/provider-nodes", { cache: "no-store", signal:AbortSignal.timeout(10000) }).catch(() => null),
        fetch("/api/proxy-pools?isActive=true", { cache: "no-store", signal:AbortSignal.timeout(10000) }).catch(() => null),
        fetchDashboardSettings().catch(() => null),
      ]);
      if (!connectionsRes.ok) {
        throw new Error(connectionsRes.status === 401
          ? "Dashboard session expired. Please sign in again."
          : "Failed to load connections (HTTP " + connectionsRes.status + ").");
      }
      const connectionsData = await connectionsRes.json();
      if (!Array.isArray(connectionsData?.connections)) {
        throw new Error("Invalid response from provider connections API.");
      }
      const nodesData = nodesRes?.ok ? await nodesRes.json().catch(() => ({})) : {};
      const proxyPoolsData = proxyPoolsRes?.ok ? await proxyPoolsRes.json().catch(() => ({})) : {};
      if (generation !== latestLoad.current) return false;
      const settingsData = settingsRes || {};
      const matching = connectionsData.connections.filter(c => matchesProviderConnection(providerId, c));
      if (providerId === "codebuddy") matching.sort((a, b) => a.provider.localeCompare(b.provider) || (a.priority || 0) - (b.priority || 0));
      setConnections(matching);
      setConnectionsLoadError("");
      if (proxyPoolsRes?.ok) {
        setProxyPools(proxyPoolsData.proxyPools || []);
      }
      if (settingsRes) {
      // Load per-provider strategy override
      const override = (settingsData.providerStrategies || {})[providerId] || {};
      setProviderStrategy(override.fallbackStrategy || null);
      setProviderStickyLimit(override.stickyRoundRobinLimit != null ? String(override.stickyRoundRobinLimit) : "1");
      // Load per-provider thinking config
      const thinkingCfg = (settingsData.providerThinking || {})[providerId] || {};
      setThinkingMode(thinkingCfg.mode || "auto");
      const autoPingSettingsKey = AUTO_PING_SETTINGS_KEYS[providerId];
      const apCfg = autoPingSettingsKey ? settingsData[autoPingSettingsKey] || {} : {};
      setAutoPing({ enabled: apCfg.enabled === true, connections: apCfg.connections || {}, schedules: apCfg.schedules || {} });
      }
      if (nodesRes?.ok) {
        let node = (nodesData.nodes || []).find((entry) => entry.id === providerId) || null;

        // Newly created compatible nodes can be briefly unavailable on one worker.
        // Retry a few times before showing "Provider not found".
        if (!node && isCompatible) {
          for (let attempt = 0; attempt < 3; attempt += 1) {
            await new Promise((resolve) => setTimeout(resolve, 150));
            const retryRes = await fetch("/api/provider-nodes", { cache: "no-store", signal:AbortSignal.timeout(10000) });
            if (!retryRes.ok) continue;
            const retryData = await retryRes.json();
            node = (retryData.nodes || []).find((entry) => entry.id === providerId) || null;
            if (node) break;
          }
        }

        if (generation === latestLoad.current) setProviderNode(node);
      }
      return true;
    } catch (error) {
      if (generation !== latestLoad.current) return false;
      console.error("Error fetching connections:", error);
      setConnectionsLoadError(error?.message || "Unable to load provider connections.");
      return false;
    } finally {
      if (generation === latestLoad.current) setLoading(false);
    }
  }, [providerId, isCompatible]);

  const handleUpdateNode = async (formData) => {
    try {
      const res = await fetch(`/api/provider-nodes/${providerId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(formData),
      });
      const data = await res.json();
      if (res.ok) {
        setProviderNode(data.node);
        await fetchConnections();
        setShowEditNodeModal(false);
      }
    } catch (error) {
      console.log("Error updating provider node:", error);
    }
  };

  const saveProviderStrategy = async (strategy, stickyLimit) => {
    try {
      const settingsRes = await fetch("/api/settings", { cache: "no-store" });
      const settingsData = settingsRes.ok ? await settingsRes.json() : {};
      const current = settingsData.providerStrategies || {};

      // Build override: null strategy means remove override, use global
      const override = { ...(current[providerId] || {}) };
      delete override.fallbackStrategy;
      delete override.stickyRoundRobinLimit;
      if (strategy) override.fallbackStrategy = strategy;
      if (strategy === "round-robin" && stickyLimit !== "") {
        override.stickyRoundRobinLimit = Number(stickyLimit) || 3;
      }

      const updated = { ...current };
      if (Object.keys(override).length === 0) {
        delete updated[providerId];
      } else {
        updated[providerId] = override;
      }

      await fetch("/api/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ providerStrategies: updated }),
      });
    } catch (error) {
      console.log("Error saving provider strategy:", error);
    }
  };

  const handleRoundRobinToggle = (enabled) => {
    const strategy = enabled ? "round-robin" : null;
    const sticky = enabled ? (providerStickyLimit || "1") : providerStickyLimit;
    if (enabled && !providerStickyLimit) setProviderStickyLimit("1");
    setProviderStrategy(strategy);
    saveProviderStrategy(strategy, sticky);
  };

  const handleStickyLimitChange = (value) => {
    setProviderStickyLimit(value);
    saveProviderStrategy("round-robin", value);
  };

  const saveThinkingConfig = async (mode) => {
    try {
      const settingsRes = await fetch("/api/settings", { cache: "no-store" });
      const settingsData = settingsRes.ok ? await settingsRes.json() : {};
      const current = settingsData.providerThinking || {};
      const updated = { ...current };
      if (!mode || mode === "auto") {
        delete updated[providerId];
      } else {
        updated[providerId] = { mode };
      }
      await fetch("/api/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ providerThinking: updated }),
      });
    } catch (error) {
      console.log("Error saving thinking config:", error);
    }
  };

  const handleThinkingModeChange = (mode) => {
    setThinkingMode(mode);
    saveThinkingConfig(mode);
  };

  const saveAutoPing = async (next) => {
    const autoPingSettingsKey = AUTO_PING_SETTINGS_KEYS[providerId];
    if (!autoPingSettingsKey) return;

    setAutoPing(next);
    try {
      await fetch("/api/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ [autoPingSettingsKey]: next }),
      });
    } catch (error) {
      console.log("Error saving auto-ping config:", error);
    }
  };

  const handleSaveAutoPing = (connectionId, { reactive, schedule }) => {
    saveAutoPing({
      ...autoPing,
      connections: { ...autoPing.connections, [connectionId]: reactive },
      schedules: { ...autoPing.schedules, [connectionId]: schedule },
    });
  };

  useEffect(() => {
    fetchConnections();
    fetchAliases();
    fetchCustomModels();
    fetchDisabledModels();
  }, [fetchConnections, fetchAliases, fetchCustomModels, fetchDisabledModels]);

  // Live per-connection catalogs (cursor, zed): the static registry carries
  // no usable list, so resolve from the active connection. Fires only when
  // the provider id or connection list changes — no polling, no loop.
  // Cursor path is statement-identical to before; zed adds error surfacing.
  useEffect(() => {
    const isLiveCatalog = providerId === "cursor" || providerId === "zed" || providerId === "opencode";
    if (!isLiveCatalog) {
      setLiveModels([]);
      return;
    }

    const connection = providerId === "opencode"
      ? { id: "opencode" }
      : connections.find((item) => item.isActive !== false);
    if (!connection?.id) {
      setLiveModels([]);
      if (providerId === "zed" || providerId === "opencode") setLiveModelsError(null);
      return;
    }

    let cancelled = false;
    if (providerId === "zed" || providerId === "opencode") setLiveModelsError(null);
    fetch(`/api/providers/${connection.id}/models`, { cache: "no-store" })
      .then(async (res) => ({ ok: res.ok, data: await res.json().catch(() => null) }))
      .then(({ ok, data }) => {
        if (cancelled) return;
        if (ok && Array.isArray(data?.models) && data.models.length > 0) {
          setLiveModels(data.models);
          if ((providerId === "zed" || providerId === "opencode") && data?.warning) setLiveModelsError(data.warning);
          return;
        }
        if (providerId === "zed" || providerId === "opencode") {
          setLiveModels([]);
          setLiveModelsError(data?.warning || data?.error || "The live model catalog is unavailable.");
        }
      })
      .catch(() => {
        if (!cancelled && (providerId === "zed" || providerId === "opencode")) {
          setLiveModels([]);
          setLiveModelsError("Failed to reach the live model catalog.");
        }
      });

    return () => { cancelled = true; };
  }, [providerId, connections]);

  // Fetch suggested models from provider's public API (if configured)
  useEffect(() => {
    const fetcher = (OAUTH_PROVIDERS[providerId] || APIKEY_PROVIDERS[providerId] || FREE_PROVIDERS[providerId] || FREE_TIER_PROVIDERS[providerId])?.modelsFetcher;
    if (!fetcher) return;
    fetchSuggestedModels(fetcher).then(setSuggestedModels);
  }, [providerId]);

  const handleSetAlias = async (modelId, alias, providerAliasOverride = providerAlias) => {
    const fullModel = `${providerAliasOverride}/${modelId}`;
    try {
      const res = await fetch("/api/models/alias", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model: fullModel, alias }),
      });
      if (res.ok) {
        await fetchAliases();
      } else {
        const data = await res.json();
        alert(data.error || "Failed to set alias");
      }
    } catch (error) {
      console.log("Error setting alias:", error);
    }
  };

  const handleDeleteAlias = async (alias) => {
    try {
      const res = await fetch(`/api/models/alias?alias=${encodeURIComponent(alias)}`, {
        method: "DELETE",
      });
      if (res.ok) {
        await fetchAliases();
      }
    } catch (error) {
      console.log("Error deleting alias:", error);
    }
  };

  const handleAddCustomModel = async (modelId, type = "llm", providerAliasOverride = providerStorageAlias, caps, transport = null, tokenLimits) => {
    try {
      const res = await fetch("/api/models/custom", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          providerAlias: providerAliasOverride,
          id: modelId,
          type,
          ...(caps ? { caps } : {}),
          ...(transport ? { transport } : {}),
          ...(tokenLimits !== undefined ? { tokenLimits } : {}),
        }),
      });
      if (res.ok) {
        await fetchCustomModels();
        if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("customModelChanged"));
      } else {
        const data = await res.json();
        alert(data.error || "Failed to add custom model");
      }
    } catch (error) {
      console.log("Error adding custom model:", error);
    }
  };

  const saveModelTokenLimits = async (id, tokenLimits) => {
    const res = await fetch("/api/models/custom", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ providerAlias: providerStorageAlias, id, type: "llm", tokenLimits }),
    });
    if (!res.ok) throw new Error((await res.json()).error || "Failed to save limits");
    await fetchCustomModels();
    window.dispatchEvent(new CustomEvent("customModelChanged"));
  };
  const getStoredTokenLimits = id => customModels.find(m => m.providerAlias === providerStorageAlias && m.id === id && (m.kind || m.type || "llm") === "llm")?.tokenLimits || null;

  const handleDeleteCustomModel = async (modelId, type = "llm", providerAliasOverride = providerStorageAlias) => {
    try {
      const params = new URLSearchParams({ providerAlias: providerAliasOverride, id: modelId, type });
      const res = await fetch(`/api/models/custom?${params}`, { method: "DELETE" });
      if (res.ok) {
        await fetchCustomModels();
        if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("customModelChanged"));
      }
    } catch (error) {
      console.log("Error deleting custom model:", error);
    }
  };

  const handleImportCustomModelsBulk = async (incomingModels, providerAliasOverride = providerStorageAlias) => {
    const seen = new Set();
    const normalized = [];
    for (const model of incomingModels || []) {
      const rawId = typeof model === "string" ? model : (model?.id || model?.model || model?.name);
      if (!rawId || seen.has(rawId)) continue;
      const modelObject = typeof model === "string" ? { id: rawId } : { ...model, id: rawId };
      const kind = inferCatalogModelKind(modelObject);
      if (kind !== "llm") continue;
      seen.add(rawId);
      normalized.push({
        id: rawId,
        name: modelObject.display_name || modelObject.displayName || modelObject.name || rawId,
        type: "llm",
        reportedTokenLimits: reportedTokenLimits(modelObject),
      });
    }
    if (normalized.length === 0) {
      return { success: true, total: 0, added: 0, skipped: 0 };
    }

    const res = await fetch("/api/models/custom", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ providerAlias: providerAliasOverride, models: normalized }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Failed to import models");

    await fetchCustomModels();
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("customModelChanged"));
    }
    return data;
  };

  const handleRunOneByOneTest = async () => {
    if (oneByOneRunning || connections.length === 0) return;

    const queuedState = Object.fromEntries(
      connections.map((connection) => [connection.id, { state: "queued", error: null }]),
    );

    stopOneByOneRef.current = false;
    setOneByOneRunning(true);
    setOneByOneStopping(false);
    setOneByOneCurrentConnectionId(null);
    setOneByOneResults(queuedState);
    setOneByOneSummary({ total: connections.length, completed: 0, passed: 0, failed: 0, blocked: 0, stopped: false });

    let passed = 0;
    let failed = 0;
    let blocked = 0;

    try {
      for (let index = 0; index < connections.length; index += 1) {
        if (stopOneByOneRef.current) {
          setOneByOneSummary({
            total: connections.length,
            completed: index,
            passed,
            failed,
            blocked,
            stopped: true,
          });
          break;
        }

        const connection = connections[index];
        setOneByOneCurrentConnectionId(connection.id);
        setOneByOneResults((prev) => ({
          ...prev,
          [connection.id]: { state: "testing", error: null },
        }));

        try {
          const res = await fetch(`/api/providers/${connection.id}/test`, { method: "POST" });
          const data = await res.json();
          const outcome = connectionTestOutcome(data, res.ok);
          if (outcome.state === "success") passed += 1;
          else if (outcome.state === "blocked") blocked += 1;
          else failed += 1;
          setOneByOneResults(prev => ({...prev,[connection.id]:outcome}));
        } catch (error) {
          failed += 1;
          setOneByOneResults((prev) => ({
            ...prev,
            [connection.id]: {
              state: "failed",
              error: error.message || "Test failed",
            },
          }));
        }

        setOneByOneSummary({
          total: connections.length,
          completed: index + 1,
          passed,
          failed,
          blocked,
          stopped: false,
        });

        if (index < connections.length - 1) {
          await sleep(ONE_BY_ONE_DELAY_MS);
        }
      }
    } finally {
      setOneByOneCurrentConnectionId(null);
      setOneByOneRunning(false);
      setOneByOneStopping(false);
      stopOneByOneRef.current = false;
    }
  };

  const handleStopOneByOneTest = () => {
    if (!oneByOneRunning) return;
    stopOneByOneRef.current = true;
    setOneByOneStopping(true);
  };

  const handleDelete = async (id) => {
    setConfirmState({
      title: "Delete Connection",
      message: "Delete this connection?",
      onConfirm: async () => {
        setConfirmState(null);
        try {
          const res = await fetch(`/api/providers/${id}`, { method: "DELETE" });
          if (res.ok) {
            setConnections(prev => prev.filter(c => c.id !== id));
          }
        } catch (error) {
          console.log("Error deleting connection:", error);
        }
      }
    });
  };

  const handleBulkDelete = () => {
    const count = selectedConnectionIds.length;
    if (count === 0) return;
    setConfirmState({
      title: `Delete ${count} Connection${count > 1 ? "s" : ""}`,
      message: `Delete ${count} connection${count > 1 ? "s" : ""}? This cannot be undone.`,
      onConfirm: async () => {
        setConfirmState(null);
        let failed = 0;
        const idsToDelete = [...selectedConnectionIds];
        for (const id of idsToDelete) {
          try {
            const res = await fetch(`/api/providers/${id}`, { method: "DELETE" });
            if (!res.ok) failed += 1;
          } catch (error) {
            console.log("Error deleting connection:", error);
            failed += 1;
          }
        }
        setConnections(prev => prev.filter(c => !idsToDelete.includes(c.id)));
        setSelectedConnectionIds([]);
        if (failed > 0) alert(`Deleted ${idsToDelete.length - failed} connection(s), ${failed} failed.`);
      }
    });
  };

  const handleOAuthSuccess = () => {
    if (["qwen-cli", "codebuddy"].includes(providerId) && qwenOAuthPopupRef.current && !qwenOAuthPopupRef.current.closed) {
      qwenOAuthPopupRef.current.close();
      qwenOAuthPopupRef.current = null;
    }
    fetchConnections();
    setShowOAuthModal(false);
    setReconnectConnectionId(null);
  };

  const closeOAuthModal = () => {
    setShowOAuthModal(false);
    setReconnectConnectionId(null);
  };

  const handleReconnect = (connection) => {
    setShowEditModal(false);
    setReconnectConnectionId(connection.id);
    setShowOAuthModal(true);
  };

  const handleIFlowCookieSuccess = () => {
    fetchConnections();
    setShowIFlowCookieModal(false);
  };

  const handleSaveApiKey = async (formData) => {
    setAddConnectionError("");
    try {
      const res = await fetch("/api/providers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider: providerId, ...formData }),
      });

      let data = null;
      try {
        data = await res.json();
      } catch {
        data = null;
      }

      if (res.ok) {
        await fetchConnections();
        setShowAddApiKeyModal(false);
        return;
      }

      setAddConnectionError(data?.error || "Failed to save connection");
    } catch (error) {
      console.log("Error saving connection:", error);
      setAddConnectionError("Failed to save connection");
    }
  };

  const handleUpdateConnection = async (formData) => {
    try {
      const res = await fetch(`/api/providers/${selectedConnection.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(formData),
      });
      if (res.ok) {
        await fetchConnections();
        setShowEditModal(false);
      }
    } catch (error) {
      console.log("Error updating connection:", error);
    }
  };

  const handleUpdateConnectionStatus = async (id, isActive) => {
    try {
      const res = await fetch(`/api/providers/${id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isActive }),
      });
      if (res.ok) {
        setConnections(prev => prev.map(c => c.id === id ? { ...c, isActive } : c));
      }
    } catch (error) {
      console.log("Error updating connection status:", error);
    }
  };

  const handleSwapPriority = async (index1, index2) => {
    if (!connections[index1] || !connections[index2] || connections[index1].provider !== connections[index2].provider) return;
    const priority1 = providerId === "codebuddy" ? connections[index1].priority : index1;
    const priority2 = providerId === "codebuddy" ? connections[index2].priority : index2;
    // Optimistic update state
    const newConnections = [...connections];
    [newConnections[index1], newConnections[index2]] = [newConnections[index2], newConnections[index1]];
    setConnections(newConnections);

    try {
      await Promise.all([
        fetch(`/api/providers/${newConnections[index1].id}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ priority: priority1 }),
        }),
        fetch(`/api/providers/${newConnections[index2].id}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ priority: priority2 }),
        }),
      ]);
    } catch (error) {
      console.log("Error swapping priority:", error);
      await fetchConnections();
    }
  };

  const selectedConnections = connections.filter((conn) => selectedConnectionIds.includes(conn.id));
  const allSelected = connections.length > 0 && selectedConnectionIds.length === connections.length;

  const toggleSelectConnection = (connectionId) => {
    setSelectedConnectionIds((prev) => (
      prev.includes(connectionId)
        ? prev.filter((id) => id !== connectionId)
        : [...prev, connectionId]
    ));
  };

  const toggleSelectAllConnections = () => {
    if (allSelected) {
      setSelectedConnectionIds([]);
      return;
    }
    setSelectedConnectionIds(connections.map((conn) => conn.id));
  };

  const clearSelection = () => {
    setSelectedConnectionIds([]);
    setBulkProxyPoolId("__none__");
  };

  useEffect(() => {
    setSelectedConnectionIds((prev) => prev.filter((id) => connections.some((conn) => conn.id === id)));
  }, [connections]);

  const selectedProxySummary = (() => {
    if (selectedConnections.length === 0) return "";
    const poolIds = new Set(selectedConnections.map((conn) => conn.providerSpecificData?.proxyPoolId || "__none__"));
    if (poolIds.size === 1) {
      const onlyId = [...poolIds][0];
      if (onlyId === "__none__") return "All selected currently unbound";
      const pool = proxyPools.find((p) => p.id === onlyId);
      return `All selected currently bound to ${pool?.name || onlyId}`;
    }
    return "Selected connections have mixed proxy bindings";
  })();

  const openBulkProxyModal = () => {
    if (selectedConnections.length === 0) return;
    const uniquePoolIds = [...new Set(selectedConnections.map((conn) => conn.providerSpecificData?.proxyPoolId || "__none__"))];
    setBulkProxyPoolId(uniquePoolIds.length === 1 ? uniquePoolIds[0] : "__none__");
    setShowBulkProxyModal(true);
  };

  const closeBulkProxyModal = () => {
    if (bulkUpdatingProxy) return;
    setShowBulkProxyModal(false);
  };

  const applyProxyAssignments = async (assignments) => {
    setBulkUpdatingProxy(true);
    try {
      let failed = 0;
      for (const { connectionId, proxyPoolId } of assignments) {
        try {
          const res = await fetch(`/api/providers/${connectionId}`, {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ proxyPoolId }),
          });
          if (!res.ok) failed += 1;
        } catch (e) {
          console.log("Error applying proxy for", connectionId, e);
          failed += 1;
        }
      }
      if (failed > 0) alert(`Updated with ${failed} failed request(s).`);
      await fetchConnections();
      setShowBulkProxyModal(false);
    } finally {
      setBulkUpdatingProxy(false);
    }
  };

  const handleApplySinglePool = (proxyPoolId) => {
    const targets = connections.map((c) => ({ connectionId: c.id, proxyPoolId }));
    return applyProxyAssignments(targets);
  };

  const handleApplyOneToOne = () => {
    const activePools = proxyPools.filter((p) => p.isActive === true);
    if (activePools.length === 0) {
      alert("No active proxy pools available.");
      return;
    }
    const targets = connections.map((c, i) => ({
      connectionId: c.id,
      proxyPoolId: activePools[i % activePools.length].id,
    }));
    return applyProxyAssignments(targets);
  };


  const isSelected = (connectionId) => selectedConnectionIds.includes(connectionId);

  const connectionsList = (
    <div className="flex min-w-0 flex-col divide-y divide-black/[0.03] dark:divide-white/[0.03] max-h-[500px] overflow-y-auto pr-1">
      {connections
        .map((conn, index) => (
          <div key={conn.id} className="flex min-w-0 items-stretch">
            <div className="flex shrink-0 items-start pl-1 pt-3 sm:items-center sm:pl-2 sm:pt-0">
              <input
                type="checkbox"
                checked={isSelected(conn.id)}
                onChange={() => toggleSelectConnection(conn.id)}
                className="h-4 w-4 rounded border-gray-300 text-primary focus:ring-primary"
              />
            </div>
            <div className="flex-1 min-w-0">
              {providerId === "codebuddy" && (
                <div className="pt-2 pl-3 text-xs text-text-muted">
                  {conn.provider === "codebuddy-cn" ? "China · Legacy (cbcn/)" : conn.provider === "codebuddy-intl" ? "International · Legacy (cbai/)" : conn.providerSpecificData?.region === "intl" ? "International · CLI" : "China · CLI"}
                </div>
              )}
              <ConnectionRow
                connection={conn}
                proxyPools={proxyPools}
                isOAuth={isOAuth}
                isFirst={index === 0 || connections[index - 1]?.provider !== conn.provider}
                isLast={index === connections.length - 1 || connections[index + 1]?.provider !== conn.provider}
                onMoveUp={() => handleSwapPriority(index, index - 1)}
                onMoveDown={() => handleSwapPriority(index, index + 1)}
                onToggleActive={(isActive) => handleUpdateConnectionStatus(conn.id, isActive)}
                autoPing={AUTO_PING_SETTINGS_KEYS[providerId] && conn.authType === "oauth" ? {
                  isActive: autoPing.connections[conn.id] === true || autoPing.schedules?.[conn.id]?.enabled === true,
                  reactiveOn: autoPing.connections[conn.id] === true,
                  provider: providerId,
                  scheduleOn: autoPing.schedules?.[conn.id]?.enabled === true,
                  scheduleSummary: getScheduleSlotLabels(autoPing.schedules?.[conn.id]).join(" / "),
                  onConfigure: () => setScheduleConnection(conn),
                } : null}
                onUpdateProxy={async (proxyPoolId) => {
                  try {
                    const res = await fetch(`/api/providers/${conn.id}`, {
                      method: "PUT",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({ proxyPoolId: proxyPoolId || null }),
                    });
                    if (res.ok) {
                      setConnections(prev => prev.map(c =>
                        c.id === conn.id
                          ? { ...c, providerSpecificData: { ...c.providerSpecificData, proxyPoolId: proxyPoolId || null } }
                          : c
                      ));
                    }
                  } catch (error) {
                    console.log("Error updating proxy:", error);
                  }
                }}
                onEdit={() => {
                  setSelectedConnection(conn);
                  setShowEditModal(true);
                }}
                onDelete={() => handleDelete(conn.id)}
                oneByOneStatus={oneByOneResults[conn.id] || null}
              />
            </div>
          </div>
        ))}
    </div>
  );

  const activePools = proxyPools.filter((p) => p.isActive === true);

  const bulkActionModal = (
    <Modal
      isOpen={showBulkProxyModal}
      onClose={closeBulkProxyModal}
      title={`Apply Proxy (${connections.length} connections)`}
    >
      <div className="flex flex-col gap-3">
        <div className="flex flex-col">
          <button
            onClick={handleApplyOneToOne}
            disabled={bulkUpdatingProxy || activePools.length === 0}
            className="flex items-center gap-2 rounded-lg px-3 py-2 text-left transition-colors hover:bg-black/[0.04] dark:hover:bg-white/[0.04] disabled:cursor-not-allowed disabled:opacity-50"
          >
            <span className="material-symbols-outlined text-text-muted text-[18px]">sync_alt</span>
            <span className="text-sm text-text-main">One-to-one (rotate)</span>
          </button>
          <button
            onClick={() => handleApplySinglePool(null)}
            disabled={bulkUpdatingProxy}
            className="flex items-center gap-2 rounded-lg px-3 py-2 text-left transition-colors hover:bg-black/[0.04] dark:hover:bg-white/[0.04] disabled:cursor-not-allowed disabled:opacity-50"
          >
            <span className="material-symbols-outlined text-text-muted text-[18px]">link_off</span>
            <span className="text-sm text-text-main">None (unbind all)</span>
          </button>
          {proxyPools.map((pool) => (
            <button
              key={pool.id}
              onClick={() => handleApplySinglePool(pool.id)}
              disabled={bulkUpdatingProxy || pool.isActive !== true}
              className="flex items-center gap-2 rounded-lg px-3 py-2 text-left transition-colors hover:bg-black/[0.04] dark:hover:bg-white/[0.04] disabled:cursor-not-allowed disabled:opacity-50"
            >
              <span className="material-symbols-outlined text-text-muted text-[18px]">lan</span>
              <span className="truncate text-sm text-text-main">{pool.name}</span>
              {pool.isActive !== true && (
                <span className="text-[10px] text-text-muted">(inactive)</span>
              )}
            </button>
          ))}
        </div>

        {bulkUpdatingProxy && <p className="text-xs text-text-muted">Applying...</p>}

        <Button onClick={closeBulkProxyModal} variant="ghost" fullWidth disabled={bulkUpdatingProxy}>
          Cancel
        </Button>
      </div>
    </Modal>
  );

  const testOneAvailableModel = async (modelId) => {
    const startedAt = performance.now();
    try {
      const res = await fetch("/api/models/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model: `${providerStorageAlias}/${modelId}` }),
      });
      const data = await res.json().catch(() => ({}));
      return normalizeModelTestResult(data, Math.round(performance.now() - startedAt));
    } catch (error) {
      return normalizeModelTestResult(
        { ok: false, error: error.message || "Network error", accessed: false, replied: false },
        Math.round(performance.now() - startedAt),
      );
    }
  };

  const handleTestModel = async (modelId) => {
    if (
      modelTestHydratedProvider !== providerStorageAlias ||
      testingModelIds.has(modelId) ||
      testingAllModels
    ) return;
    setTestingModelIds(new Set([modelId]));
    setModelsTestError("");
    try {
      const result = await testOneAvailableModel(modelId);
      const nextResults = { ...modelTestResults, [modelId]: result };
      setModelTestResults(nextResults);
      const saved = await saveModelTestState(
        providerStorageAlias,
        modelSortOrder,
        nextResults,
        modelBatchSummary?.type === "test" ? modelBatchSummary : null,
      );
      if (!saved) setModelsTestError("Test result could not be saved to database.");
      else if (!result.ok) setModelsTestError(result.error || "Model not reachable");
    } finally {
      setTestingModelIds(new Set());
    }
  };

  const getBuiltInLlmModels = () => {
    const merged = providerId === "opencode"
      ? models
      : [
          ...models,
          ...kiloFreeModels.filter((fm) => !models.some((model) => model.id === fm.id)),
        ];
    const seen = new Set();
    return merged.filter((model) => {
      if (!model?.id || seen.has(model.id)) return false;
      const kind = getModelKind(model);
      if (kind && kind !== "llm") return false;
      seen.add(model.id);
      return true;
    });
  };

  const getAvailableCustomRows = () => {
    const rows = getProviderCustomModelRows({
      customModels,
      modelAliases,
      providerAlias: providerStorageAlias,
      builtInModels: isCompatible ? [] : models,
      type: "llm",
    });
    if (providerId !== "opencode") return rows;
    // Preserve historical saved models but do not offer retired custom IDs for testing.
    const liveChatIds = new Set(liveModels.filter((model) => model.kind === "llm").map((model) => model.id));
    return rows.filter((model) => liveChatIds.has(model.id));
  };

  const getActiveAvailableModels = () => {
    const disabledSet = new Set(disabledModelIds);
    const rows = [
      ...getBuiltInLlmModels()
        .filter((model) => !disabledSet.has(model.id))
        .map((model) => ({ id: model.id, name: model.name || model.id, kind: "llm", source: "builtin", raw: model })),
      ...getAvailableCustomRows().map((model) => ({
        id: model.id,
        name: model.name || model.id,
        kind: "llm",
        source: model.source || "custom",
        alias: model.alias,
        raw: model,
      })),
    ];
    const seen = new Set();
    const deduped = rows.filter((model) => {
      if (!model.id || seen.has(model.id)) return false;
      seen.add(model.id);
      return true;
    });

    if (modelSortOrder.length === 0) return deduped;
    const byId = new Map(deduped.map((model) => [model.id, model]));
    return [
      ...modelSortOrder.map((id) => byId.get(id)).filter(Boolean),
      ...deduped.filter((model) => !modelSortOrder.includes(model.id)),
    ];
  };

  const modelConnections = providerId === "codebuddy" ? connections.filter(c => c.provider === "codebuddy") : connections;

  const handleImportAllAvailableModels = async () => {
    if (importingAllModels || testingAllModels) return;
    const activeConnection =
      modelConnections.find((connection) => connection.isActive !== false) || modelConnections[0];
    const catalogTargetId = activeConnection?.id || (isFreeNoAuth ? providerId : null);
    if (!catalogTargetId) {
      setModelBatchSummary({
        type: "error",
        text: "Add an active connection first so TopRouter can read the provider /models catalog.",
      });
      return;
    }

    setImportingAllModels(true);
    setModelBatchSummary(null);
    setModelsTestError("");
    try {
      const res = await fetch(`/api/providers/${catalogTargetId}/models`, { cache: "no-store" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to fetch provider models");

      if (!Array.isArray(data.models) || data.models.length === 0) throw Error(data.warning || "Provider returned no models; existing models were not changed.");
      const liveModels = data.models;
      const builtInIds = new Set(getBuiltInLlmModels().map((model) => model.id));
      const existingCustomIds = new Set(getAvailableCustomRows().map((model) => model.id));
      const toImport = [];
      const seen = new Set();
      for (const model of liveModels) {
        const rawId0 = typeof model === "string" ? model : (model?.id || model?.model || model?.name);
        const id = providerId === "qoder" && rawId0 ? rawId0.replace(/^qoder\//, "") : rawId0;
        if (!id || seen.has(id) || builtInIds.has(id) || existingCustomIds.has(id)) continue;
        const modelObject = typeof model === "string" ? { id } : { ...model, id };
        const kind = inferCatalogModelKind(modelObject);
        if (kind !== "llm") continue;
        seen.add(id);
        toImport.push({
          ...modelObject,
          id,
          name: modelObject.display_name || modelObject.displayName || modelObject.name || id,
        });
      }

      const result = await handleImportCustomModelsBulk(toImport, providerStorageAlias);
      const restored = new Set(disabledModelIds.filter(id => builtInIds.has(id))).size;
      if (disabledModelIds.length > 0) {
        const restore = await fetch(`/api/models/disabled?providerAlias=${encodeURIComponent(providerStorageAlias)}`, { method: "DELETE" });
        if (!restore.ok) throw Error("Catalog imported, but disabled models could not be restored.");
        await fetchDisabledModels();
      }
      setModelBatchSummary({
        type: "import",
        total: liveModels.length,
        imported: (result.added || 0) + restored,
        skipped: Math.max(0, liveModels.length - (result.added || 0) - restored),
        warning: data.warning || "",
      });
    } catch (error) {
      setModelBatchSummary({ type: "error", text: error.message || "Import All failed" });
    } finally {
      setImportingAllModels(false);
    }
  };

  const handleTestAllAvailableModels = async () => {
    if (
      modelTestHydratedProvider !== providerStorageAlias ||
      testingAllModels
    ) return;
    const available = getActiveAvailableModels();
    if (available.length === 0) return;
    const hasConnection =
      modelConnections.some((connection) => connection.isActive !== false) || modelConnections.length > 0;
    if (!hasConnection && !isFreeNoAuth) {
      setModelBatchSummary({
        type: "error",
        text: "Add an active connection first to test provider models.",
      });
      return;
    }

    const results = { ...modelTestResults };
    const ids = available.map((model) => model.id);
    let passed = 0;
    let tested = 0;
    let blocked = 0;
    setTestingAllModels(true);
    setModelsTestError("");
    setModelBatchSummary(null);
    setTestingAllProgress({ current: 0, total: available.length });

    try {
      for (let index = 0; index < available.length; index += 1) {
        const model = available[index];
        setTestingModelIds(new Set([model.id]));
        setTestingAllProgress({ current: index + 1, total: available.length });

        const result = await testOneAvailableModel(model.id);
        results[model.id] = result;
        tested += 1;
        if (result.ok) passed += 1;
        else if (result.classification === "POLICY_BLOCKED") blocked += 1;
        setModelTestResults({ ...results });

        const completed = index + 1;
        const checkpointSummary = {
          type: "test-progress",
          total: available.length,
          completed: tested,
          passed,
          failed: tested - passed - blocked,
          blocked,
          testedAt: new Date().toISOString(),
        };
        const checkpointSaved = await saveModelTestState(
          providerStorageAlias,
          ids,
          results,
          checkpointSummary,
        );
        if (!checkpointSaved) {
          setModelsTestError(
            `Test progress ${completed}/${available.length} could not be saved to database.`,
          );
        }
        // An upstream limit on one model must not block another model.
        if (providerId === "opencode" && index + 1 < available.length) {
          await new Promise((resolve) => setTimeout(resolve, 800));
        }
      }

      const sortedOrder = sortModelIdsByTestResult(ids, results);
      setModelSortOrder(sortedOrder);

      const total = available.length;
      const failed = tested - passed - blocked;
      const finalSummary = {
        type: "test",
        total,
        completed: tested,
        passed,
        failed,
        blocked,
        testedAt: new Date().toISOString(),
      };
      const saved = await saveModelTestState(
        providerStorageAlias,
        sortedOrder,
        results,
        finalSummary,
      );
      setModelBatchSummary(finalSummary);
      if (!saved) setModelsTestError("Detection finished, but results could not be saved to database.");
      else if (failed > 0 || blocked > 0) setModelsTestError(`${failed} failed; ${blocked} blocked by policy. Blocked tests did not reach the provider.`);
    } catch (error) {
      setModelBatchSummary({ type: "error", text: error.message || "Test All failed" });
      setModelsTestError(error.message || "Test All failed");
    } finally {
      setTestingModelIds(new Set());
      setTestingAllProgress({ current: 0, total: 0 });
      setTestingAllModels(false);
    }
  };

  const handleDeleteAllAvailableModels = () => {
    const builtInIds = isCompatible ? [] : getBuiltInLlmModels().map((model) => model.id);
    const customRows = getAvailableCustomRows();
    const total = new Set([...builtInIds, ...customRows.map((model) => model.id)]).size;
    if (total === 0) return;

    setConfirmState({
      title: "Delete All Available Models",
      message: isCompatible
        ? `Delete all ${total} models from this custom provider? This cannot be undone.`
        : `Remove all ${total} active models from Available Models? Built-in models will be disabled and can be restored with Active All; imported/custom models will be deleted.`,
      onConfirm: async () => {
        setConfirmState(null);
        try {
          if (builtInIds.length > 0) {
            const disableRes = await fetch("/api/models/disabled", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ providerAlias: providerStorageAlias, ids: builtInIds }),
            });
            if (!disableRes.ok) throw new Error("Failed to disable built-in models");
          }

          const customParams = new URLSearchParams({
            providerAlias: providerStorageAlias,
            type: "llm",
          });
          const customRes = await fetch(`/api/models/custom?${customParams}`, { method: "DELETE" });
          if (!customRes.ok) throw new Error("Failed to delete imported/custom models");

          const aliasParams = new URLSearchParams({
            providerAlias: providerStorageAlias,
            providerId,
          });
          const aliasRes = await fetch(`/api/models/alias?${aliasParams}`, { method: "DELETE" });
          if (!aliasRes.ok) throw new Error("Failed to delete model aliases");

          await Promise.all([fetchDisabledModels(), fetchCustomModels(), fetchAliases()]);
          setModelTestResults({});
          setModelSortOrder([]);
          await clearModelTestState(providerStorageAlias);
          setModelsTestError("");
          setModelBatchSummary({ type: "delete", total });
          if (typeof window !== "undefined") {
            window.dispatchEvent(
              new CustomEvent("modelTestStateCleared", {
                detail: { providerAlias: providerStorageAlias },
              }),
            );
            window.dispatchEvent(new CustomEvent("customModelChanged"));
          }
        } catch (error) {
          setModelBatchSummary({ type: "error", text: error.message || "Delete All failed" });
        }
      },
    });
  };

  const renderModelsSection = () => {
    if (isCompatible) {
      return (
        <CompatibleModelsSection
          providerStorageAlias={providerStorageAlias}
          providerDisplayAlias={providerDisplayAlias}
          modelAliases={modelAliases}
          customModels={customModels}
          copied={copied}
          onCopy={copy}
          onSetAlias={handleSetAlias}
          onDeleteAlias={handleDeleteAlias}
          onAddCustomModel={(modelId) => handleAddCustomModel(modelId, "llm", providerStorageAlias)}
          onSaveTokenLimits={saveModelTokenLimits}
          getStoredTokenLimits={getStoredTokenLimits}
          getCaps={getCaps}
          onImportModels={(incomingModels) => handleImportCustomModelsBulk(incomingModels, providerStorageAlias)}
          onDeleteCustomModel={(modelId) => handleDeleteCustomModel(modelId, "llm", providerStorageAlias)}
          onDeleteAllModels={handleDeleteAllAvailableModels}
          connections={connections}
          isAnthropic={isAnthropicCompatible}
        />
      );
    }
    const activeRows = getActiveAvailableModels();
    const disabledSet = new Set(disabledModelIds);
    const disabledDisplayModels = getBuiltInLlmModels().filter((model) => disabledSet.has(model.id));
    const customModelRows = getAvailableCustomRows();

    return (
      <div className="flex w-full flex-col gap-2">
        {activeRows.map((row) => {
          const model = row.raw || { id: row.id, name: row.name };
          const isCustomRow = row.source !== "builtin";
          const fullModel = `${providerDisplayAlias}/${row.id}`;
          const deleteCustom = () => {
            if (row.source === "legacyAlias") {
              handleDeleteAlias(row.alias);
            } else {
              handleDeleteCustomModel(row.id, "llm", providerStorageAlias);
            }
          };

          return (
            <ModelRow
              key={`${row.source}-${providerStorageAlias}/${row.id}`}
              model={{ ...model, id: row.id, name: row.name || model.name || row.id }}
              fullModel={fullModel}
              copied={copied}
              onCopy={copy}
              onDeleteAlias={isCustomRow ? deleteCustom : undefined}
              testResult={modelTestResults[row.id]}
              onTest={
                modelTestHydratedProvider === providerStorageAlias &&
                (modelConnections.length > 0 || isFreeNoAuth)
                  ? () => handleTestModel(row.id)
                  : undefined
              }
              isTesting={testingModelIds.has(row.id)}
              isCustom={isCustomRow}
              isFree={model.isFree === true || String(row.id).endsWith("-free") || String(row.id).includes(":free")}
              onDisable={!isCustomRow ? () => handleDisableModel(row.id) : undefined}
              caps={getCaps(`${providerId}/${row.id}`)}
              thinkingSuffix={resolveThinkingSuffix(row.id)}
              tokenLimits={getStoredTokenLimits(row.id)}
              onSaveTokenLimits={limits => saveModelTokenLimits(row.id, limits)}
            />
          );
        })}

        <button
          onClick={() => setShowAddCustomModel(true)}
          className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-dashed border-primary/40 px-3 py-2 text-xs text-primary transition-colors hover:border-primary hover:bg-primary/5"
        >
          <span className="material-symbols-outlined text-sm">add</span>
          Add Model
        </button>

        {providerId !== "opencode" && suggestedModels.length > 0 && (() => {
          const addedFullModels = new Set([
            ...Object.values(modelAliases),
            ...customModelRows.map((model) => model.fullModel),
          ]);
          const hardcodedIds = new Set(models.map((model) => model.id));
          const notAdded = suggestedModels.filter(
            (model) => !addedFullModels.has(`${providerStorageAlias}/${model.id}`) && !hardcodedIds.has(model.id)
          );
          if (notAdded.length === 0) return null;
          return (
            <div className="mt-2 w-full">
              <p className="mb-2 text-xs text-text-muted">Suggested free models (≥200k context):</p>
              <div className="flex flex-wrap gap-2">
                {notAdded.map((model) => (
                  <button
                    key={model.id}
                    onClick={async () => {
                      await handleAddCustomModel(model.id, "llm", providerStorageAlias);
                    }}
                    className="flex items-center gap-1 rounded-lg border border-black/10 px-2.5 py-1.5 text-xs text-text-muted transition-colors hover:border-primary/40 hover:bg-primary/5 hover:text-primary dark:border-white/10"
                    title={`${model.name} · ${(model.contextLength / 1000).toFixed(0)}k ctx`}
                  >
                    <span className="material-symbols-outlined text-[13px]">add</span>
                    {model.id.split("/").pop()}
                  </button>
                ))}
              </div>
            </div>
          );
        })()}

        {disabledDisplayModels.length > 0 && (
          <div className="mt-2 w-full">
            <p className="mb-2 text-xs text-text-muted">Disabled models ({disabledDisplayModels.length}):</p>
            <div className="flex flex-wrap gap-2">
              {disabledDisplayModels.map((model) => (
                <button
                  key={model.id}
                  onClick={() => handleEnableModel(model.id)}
                  className="flex items-center gap-1 rounded-lg border border-dashed border-black/10 px-2.5 py-1.5 text-xs text-text-muted transition-colors hover:border-primary/40 hover:bg-primary/5 hover:text-primary dark:border-white/10"
                  title="Restore model"
                >
                  <span className="material-symbols-outlined text-[13px]">add</span>
                  {model.id}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    );
  };

  if (loading) {
    return (
      <div className="flex flex-col gap-8">
        <CardSkeleton />
        <CardSkeleton />
      </div>
    );
}

  if (!providerInfo) {
    return (
      <div className="text-center py-20">
        <p className="text-text-muted">Provider not found</p>
        <Link href="/dashboard/providers" className="text-primary mt-4 inline-block">
          Back to Providers
        </Link>
      </div>
    );
  }

  // Determine icon path: OpenAI Compatible providers use specialized icons
  const getHeaderIconPath = () => {
    if (isOpenAICompatible && providerInfo.apiType) {
      return providerInfo.apiType === "responses" ? "/providers/oai-r.png" : "/providers/oai-cc.png";
    }
    if (isAnthropicCompatible) {
      return "/providers/anthropic-m.png";
    }
    return getProviderIconSrc(providerInfo.id);
  };

  return (
    <div className="flex min-w-0 flex-col gap-6 px-1 sm:gap-8 sm:px-0">
      {/* Header */}
      <div className="min-w-0">
        <Link
          href="/dashboard/providers"
          className="inline-flex items-center gap-1 text-sm text-text-muted hover:text-primary transition-colors mb-4"
        >
          <span className="material-symbols-outlined text-lg">arrow_back</span>
          Back to Providers
        </Link>
        <div className="flex min-w-0 items-center gap-3 sm:gap-4">
          <div
            className="flex size-12 shrink-0 items-center justify-center rounded-lg"
            style={{ backgroundColor: `${providerInfo.color}15` }}
          >
            {headerImgError || !getHeaderIconPath() ? (
              <span className="text-sm font-bold" style={{ color: providerInfo.color }}>
                {providerInfo.textIcon || providerInfo.id.slice(0, 2).toUpperCase()}
              </span>
            ) : (
              <Image
                src={getHeaderIconPath()}
                alt={providerInfo.name}
                width={48}
                height={48}
                className="max-h-12 max-w-12 rounded-lg object-contain"
                sizes="48px"
                onError={() => {
                  markProviderIconMissing(providerInfo.id);
                  setHeaderImgError(true);
                }}
              loading="lazy"
              decoding="async"
              />
            )}
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-3 flex-wrap">
              <h1 className="truncate text-2xl font-semibold tracking-tight sm:text-3xl">{providerInfo.name}</h1>
              {(providerInfo.notice?.apiKeyUrl || providerInfo.notice?.signupUrl || providerInfo.website) && (
                <a
                  href={providerInfo.notice?.apiKeyUrl || providerInfo.notice?.signupUrl || providerInfo.website}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-xs text-primary hover:underline inline-flex items-center gap-1"
                >
                  <span className="material-symbols-outlined text-sm">open_in_new</span>
                  {providerInfo.notice?.apiKeyUrl ? "Get API Key" : "Sign up / Learn more"}
                </a>
              )}
            </div>
            <p className="text-text-muted">
              {providerId === "opencode"
                ? (models.length ? `${models.length} free models` : "Loading free models…")
                : `${connections.length} connection${connections.length === 1 ? "" : "s"}`}
            </p>
          </div>
        </div>
      </div>

      {providerInfo.deprecated && (
        <div className="flex items-center gap-2 px-3 py-2 rounded-lg bg-yellow-500/10 border border-yellow-500/30">
          <span className="material-symbols-outlined text-[16px] text-yellow-500 mt-0.5 shrink-0">warning</span>
          <p className="text-xs text-red-600 dark:text-yellow-400 leading-relaxed">{providerInfo.deprecationNotice}</p>
        </div>
      )}

      {providerInfo.notice?.text && !providerInfo.deprecated && (
        <div className="flex flex-col gap-2 rounded-lg border border-blue-500/30 bg-blue-500/10 px-3 py-2 sm:flex-row sm:items-center">
          <span className="material-symbols-outlined text-[16px] text-blue-500 shrink-0">info</span>
          <p className="min-w-0 flex-1 text-xs leading-relaxed text-blue-600 dark:text-blue-400">{providerInfo.notice.text}</p>
          {providerInfo.notice.apiKeyUrl && (
            <a
              href={providerInfo.notice.apiKeyUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex justify-center rounded bg-blue-600 px-2 py-1 text-xs font-medium text-white transition-colors hover:bg-blue-700 sm:py-0.5"
            >
              Get API Key →
            </a>
          )}
        </div>
      )}

      {isCompatible && providerNode && (
        <Card>
          <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div className="min-w-0">
              <h2 className="text-lg font-semibold">{isAnthropicCompatible ? "Anthropic Compatible Details" : "OpenAI Compatible Details"}</h2>
              <p className="break-all text-sm text-text-muted">
                {isAnthropicCompatible ? "Messages API" : (providerNode.apiType === "responses" ? "Responses API" : "Chat Completions")} · {(providerNode.baseUrl || "").replace(/\/$/, "")}/
                {isAnthropicCompatible ? "messages" : (providerNode.apiType === "responses" ? "responses" : "chat/completions")}
              </p>
            </div>
            <div className="grid grid-cols-1 gap-2 sm:flex sm:items-center">
              <Button
                size="sm"
                icon="add"
                onClick={() => {
                  setAddConnectionError("");
                  setShowAddApiKeyModal(true);
                }}
                className="w-full sm:w-auto"
              >
                Add API Key
              </Button>
              <Button
                size="sm"
                variant="secondary"
                icon="edit"
                onClick={() => setShowEditNodeModal(true)}
                className="w-full sm:w-auto"
              >
                Edit
              </Button>
              <Button
                size="sm"
                variant="secondary"
                icon="delete"
                onClick={async () => {
                  setConfirmState({
                    title: "Delete Compatible Node",
                    message: `Delete this ${isAnthropicCompatible ? "Anthropic" : "OpenAI"} Compatible node?`,
                    onConfirm: async () => {
                      setConfirmState(null);
                      try {
                        const res = await fetch(`/api/provider-nodes/${providerId}`, { method: "DELETE" });
                        if (res.ok) {
                          router.push("/dashboard/providers");
                        }
                      } catch (error) {
                        console.log("Error deleting provider node:", error);
                      }
                    }
                  });
                }}
                className="w-full sm:w-auto"
              >
                Delete
              </Button>
            </div>
          </div>
        </Card>
      )}

      {/* Connections */}
      {providerId === "opencode" ? null : isFreeNoAuth ? (
        <NoAuthProxyCard providerId={providerId} />
      ) : (
        <Card>
          <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <h2 className="text-lg font-semibold">Connections</h2>
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-2">
              {connections.length > 0 && proxyPools.length > 0 && (
                <Button
                  size="sm"
                  variant="secondary"
                  icon="lan"
                  onClick={() => setShowBulkProxyModal(true)}
                >
                  Apply Proxy
                </Button>
              )}
              {connections.length > 0 && (
                <>
                  {selectedConnectionIds.length > 0 && (
                    <Button
                      size="sm"
                      variant="secondary"
                      icon="delete"
                      onClick={handleBulkDelete}
                      style={{ color: "var(--color-danger)" }}
                    >
                      Delete Selected ({selectedConnectionIds.length})
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant="secondary"
                    icon="sync"
                    onClick={handleRunOneByOneTest}
                    disabled={oneByOneRunning}
                  >
                    {oneByOneRunning ? "Testing One-by-One..." : "Test One-by-One"}
                  </Button>
                  {oneByOneRunning && (
                    <Button
                      size="sm"
                      variant="ghost"
                      icon="stop"
                      onClick={handleStopOneByOneTest}
                      disabled={oneByOneStopping}
                    >
                      {oneByOneStopping ? "Stopping..." : "Stop"}
                    </Button>
                  )}
                </>
              )}
              {/* Round Robin toggle */}
              <div className="flex h-9 flex-wrap items-center gap-2">
                <span className="text-[11px] text-text-muted font-medium">Round Robin</span>
                <Toggle
                  checked={providerStrategy === "round-robin"}
                  onChange={handleRoundRobinToggle}
                />
                {providerStrategy === "round-robin" && (
                  <div className="flex items-center gap-1.5">
                    <span className="text-[11px] text-text-muted">Sticky:</span>
                    <input
                      type="number"
                      min={1}
                      value={providerStickyLimit}
                      onChange={(e) => handleStickyLimitChange(e.target.value)}
                      placeholder="1"
                      className="h-8 w-14 rounded-full px-3 text-xs text-text-main lg-inset focus:outline-none focus:border-brand-500/40"
                    />
                  </div>
                )}
              </div>
            </div>
          </div>

          {connectionsLoadError && (
            <div role="alert" className="mb-4 flex flex-wrap items-center gap-3 rounded-lg border border-red-500/30 px-3 py-2 text-sm text-red-600 dark:text-red-400">
              <span>{connectionsLoadError}</span>
              <Button size="sm" variant="secondary" icon="refresh" onClick={fetchConnections}>Retry</Button>
            </div>
          )}
          {connections.length === 0 ? (
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-center gap-3">
                <div className="inline-flex items-center justify-center w-9 h-9 rounded-full bg-primary/10 text-primary shrink-0">
                  <span className="material-symbols-outlined text-[18px]">{isOAuth ? "lock" : "key"}</span>
                </div>
                <div className="min-w-0">
                  <p className="text-sm text-text-muted">{connectionsLoadError ? "Connection list unavailable" : "No connections yet"}</p>
                  {hasDualAuthModes && (
                    <p className="text-xs text-text-muted">
                      Choose {oauthConnectionLabel} or {apiKeyConnectionLabel}.
                    </p>
                  )}
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                {MCODE_LEASE_PROVIDERS.has(providerId) && (
                  <MinimaxLeaseButton providerId={providerId} onConnected={fetchConnections} />
                )}
                {hasDualAuthModes ? (
                  <>
                    <Button size="sm" icon="lock" variant="secondary" onClick={triggerOAuthConnection}>
                      {oauthConnectionLabel}
                    </Button>
                    <Button size="sm" icon="key" onClick={triggerApiKeyConnection}>
                      {apiKeyConnectionLabel}
                    </Button>
                  </>
                ) : (
                  <>
                    {!isCompatible && providerId === "iflow" && (
                      <Button size="sm" icon="cookie" variant="secondary" onClick={() => setShowIFlowCookieModal(true)}>
                        Cookie
                      </Button>
                    )}
                    {providerId === "codex" && (
                      <Button size="sm" icon="playlist_add" variant="secondary" onClick={() => setShowBulkImportCodex(true)}>
                        {translate("Bulk Add")}
                      </Button>
                    )}
                    {providerId === "grok-cli" && (
                      <Button size="sm" icon="playlist_add" variant="secondary" onClick={() => setShowBulkImportGrokCli(true)}>
                        {translate("Bulk Add")}
                      </Button>
                    )}
                    <Button
                      size="sm"
                      icon="add"
                      onClick={triggerAddConnection}
                    >
                      {isCompatible ? "Add API Key" : (providerId === "iflow" ? "OAuth" : "Add Connection")}
                    </Button>
                  </>
                )}
              </div>
            </div>
          ) : (
            <>
              {oneByOneSummary && (
                <div className="mb-4 rounded-lg border border-black/10 bg-black/[0.02] px-3 py-2 text-xs text-text-muted dark:border-white/10 dark:bg-white/[0.03]">
                  <div className="flex flex-wrap items-center gap-3">
                    <span>Total: {oneByOneSummary.total}</span>
                    <span>Completed: {oneByOneSummary.completed}</span>
                    <span>Passed: {oneByOneSummary.passed}</span>
                    <span>Failed: {oneByOneSummary.failed}</span>
                    {oneByOneSummary.blocked > 0 && <span>Blocked: {oneByOneSummary.blocked}</span>}
                    {oneByOneSummary.stopped && (
                      <span className="text-amber-600 dark:text-amber-400">Stopped</span>
                    )}
                    {oneByOneRunning && oneByOneCurrentConnectionId && (
                      <span>Running: {connections.find((conn) => conn.id === oneByOneCurrentConnectionId)?.name || oneByOneCurrentConnectionId}</span>
                    )}
                  </div>
                </div>
              )}
              {connections.length > 0 && (
                <div className="mb-3 flex items-center gap-2 border-b border-black/[0.03] pb-2 dark:border-white/[0.03]">
                  <label className="flex cursor-pointer items-center gap-1.5 text-xs text-text-muted hover:text-primary">
                    <input
                      type="checkbox"
                      checked={allSelected}
                      onChange={toggleSelectAllConnections}
                      className="h-3.5 w-3.5 rounded border-gray-300 text-primary focus:ring-primary"
                    />
                    Select All
                  </label>
                </div>
              )}
              {connectionsList}
              {!isCompatible && (
                <div className="mt-4 grid grid-cols-1 gap-2 sm:flex sm:flex-wrap">
                  {MCODE_LEASE_PROVIDERS.has(providerId) && (
                    <MinimaxLeaseButton providerId={providerId} onConnected={fetchConnections} />
                  )}
                  {providerId === "iflow" && (
                    <Button
                      size="sm"
                      icon="cookie"
                      variant="secondary"
                      onClick={() => setShowIFlowCookieModal(true)}
                      title="Add connection using browser cookie"
                      className="w-full sm:w-auto"
                    >
                      Cookie
                    </Button>
                  )}
                  {providerId === "codex" && (
                    <Button
                      size="sm"
                      icon="playlist_add"
                      variant="secondary"
                      onClick={() => setShowBulkImportCodex(true)}
                      title={translate("Bulk import codex accounts from JSON")}
                      className="w-full sm:w-auto"
                    >
                      {translate("Bulk Add")}
                    </Button>
                  )}
                  {providerId === "grok-cli" && (
                    <Button
                      size="sm"
                      icon="playlist_add"
                      variant="secondary"
                      onClick={() => setShowBulkImportGrokCli(true)}
                      title={translate("Bulk import Grok CLI accounts from JSON")}
                      className="w-full sm:w-auto"
                    >
                      {translate("Bulk Add")}
                    </Button>
                  )}
                  {hasDualAuthModes ? (
                    <>
                      <Button
                        size="sm"
                        icon="lock"
                        variant="secondary"
                        onClick={triggerOAuthConnection}
                        className="w-full sm:w-auto"
                      >
                        {oauthConnectionLabel}
                      </Button>
                      <Button
                        size="sm"
                        icon="key"
                        onClick={triggerApiKeyConnection}
                        className="w-full sm:w-auto"
                      >
                        {apiKeyConnectionLabel}
                      </Button>
                    </>
                  ) : (
                    <Button
                      size="sm"
                      icon="add"
                      onClick={triggerAddConnection}
                      className="w-full sm:w-auto"
                    >
                      Add
                    </Button>
                  )}
                </div>
              )}
            </>
          )}
        </Card>
      )}

      <CustomConfigCard providerId={providerId} />
      {/* Models */}
      <Card>
        <div className="mb-4 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-3">
            <h2 className="flex h-9 items-center text-lg font-semibold">
              {"Available Models"}
            </h2>
            {providerThinkingLevels && (
              <div className="relative">
                <select
                  value={thinkingMode}
                  onChange={(e) => handleThinkingModeChange(e.target.value)}
                  title="Appends (level) suffix to copied model names"
                  className="h-9 cursor-pointer appearance-none rounded-[14px] lg-inset pl-3 pr-8 text-sm text-text-main focus:outline-none"
                >
                  {providerThinkingLevels.map((opt) => (
                    <option key={opt} value={opt}>{`Thinking: ${opt.charAt(0).toUpperCase() + opt.slice(1)}`}</option>
                  ))}
                </select>
                <span
                  aria-hidden="true"
                  className="material-symbols-outlined pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-[18px] text-text-muted"
                >
                  expand_more
                </span>
              </div>
            )}
          </div>
          {!isCompatible && (() => {
            const activeModels = getActiveAvailableModels();
            const hasConnection = connections.some((connection) => connection.isActive !== false) || isFreeNoAuth;
            return (
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  variant="secondary"
                  icon="download"
                  onClick={handleImportAllAvailableModels}
                  disabled={!hasConnection || importingAllModels || testingAllModels}
                  title={hasConnection ? "Import all models from the provider /models endpoint" : "Add an active connection first"}
                >
                  {importingAllModels ? "Importing..." : "Import All"}
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  icon="science"
                  onClick={handleTestAllAvailableModels}
                  disabled={activeModels.length === 0 || testingAllModels || importingAllModels}
                  title={providerId === "opencode"
                    ? "Test each free model independently through OpenCode V2"
                    : "Test all active provider models"}
                >
                  {testingAllModels
                    ? `Testing ${testingAllProgress.current}/${testingAllProgress.total}`
                    : `Test All (${activeModels.length})`}
                </Button>
                <Button
                  size="sm"
                  variant="danger"
                  icon="delete"
                  onClick={handleDeleteAllAvailableModels}
                  disabled={activeModels.length === 0 || testingAllModels || importingAllModels}
                >
                  Delete All
                </Button>
                {disabledModelIds.length > 0 && (
                  <Button size="sm" variant="secondary" icon="restart_alt" onClick={handleEnableAll}>
                    Active All
                  </Button>
                )}
              </div>
            );
          })()}
        </div>
        {modelBatchSummary && (
          <div className={`mb-3 rounded-lg border px-3 py-2 text-xs ${
            modelBatchSummary.type === "error"
              ? "border-red-500/30 bg-red-500/5 text-red-600 dark:text-red-400"
              : modelBatchSummary.type === "test-progress" ||
                  (modelBatchSummary.type === "test" && (modelBatchSummary.failed > 0 || modelBatchSummary.blocked > 0))
                ? "border-amber-500/30 bg-amber-500/5 text-amber-700 dark:text-amber-400"
                : "border-green-500/30 bg-green-500/5 text-green-600 dark:text-green-400"
          }`}>
            {modelBatchSummary.type === "import" && (
              <>Imported or restored {modelBatchSummary.imported} model(s) from {modelBatchSummary.total} returned by /models. {modelBatchSummary.skipped} already existed or were skipped.{modelBatchSummary.warning ? ` ${modelBatchSummary.warning}` : ""}</>
            )}
            {modelBatchSummary.type === "test" && (
              <>Tested {modelBatchSummary.completed} models: {modelBatchSummary.passed} passed, {modelBatchSummary.failed} failed{modelBatchSummary.blocked > 0 ? `, ${modelBatchSummary.blocked} blocked` : ""}. Models sorted by fastest successful reply.</>
            )}
            {modelBatchSummary.type === "test-progress" && (
              <>Saved Test All checkpoint: {modelBatchSummary.completed}/{modelBatchSummary.total} completed, {modelBatchSummary.passed} passed, {modelBatchSummary.failed} failed{modelBatchSummary.blocked > 0 ? `, ${modelBatchSummary.blocked} blocked` : ""}. Completed model results were restored from the database.</>
            )}
            {modelBatchSummary.type === "delete" && (
              <>Removed {modelBatchSummary.total} model(s) from Available Models.</>
            )}
            {modelBatchSummary.type === "error" && modelBatchSummary.text}
          </div>
        )}
        {!!modelsTestError && (
          <div className="mb-3">
            <p className="text-xs text-red-500 break-words">{modelsTestError}</p>
            {/RegionError|hosted in China|regionNotAllowed/i.test(modelsTestError) && (() => {
              const str = typeof modelsTestError === "string" ? modelsTestError : JSON.stringify(modelsTestError);
              const linkMatch = str.match(/https:\/\/opencode\.ai\/workspace\/[^\s"')]+/);
              const wrkMatch = str.match(/wrk_[0-9A-Za-z]+/);
              const targetUrl = linkMatch
                ? (linkMatch[0].endsWith("/go") ? linkMatch[0] : `${linkMatch[0]}/go`)
                : wrkMatch
                  ? `https://opencode.ai/workspace/${wrkMatch[0]}/go`
                  : "https://opencode.ai";

              return (
                <div className="mt-1.5">
                  <a
                    href={targetUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 rounded-md bg-amber-500/10 px-2 py-0.5 text-xs font-medium text-amber-600 hover:bg-amber-500/20 dark:text-amber-400 transition-colors"
                  >
                    <span>Allow China-hosted models</span>
                    <span className="material-symbols-outlined text-[13px]">open_in_new</span>
                  </a>
                </div>
              );
            })()}
          </div>
        )}
        {(providerId === "zed" || providerId === "opencode") && !!liveModelsError && (
          <p className="text-xs text-red-500 mb-3 break-words">{liveModelsError}</p>
        )}
        {renderModelsSection()}
      </Card>

      {bulkActionModal}

      {/* Modals */}
      {providerId === "codebuddy" ? (
        showOAuthModal && <CodebuddyOAuthModal
          popupRef={qwenOAuthPopupRef}
          onSuccess={handleOAuthSuccess}
          onClose={() => {
            if (qwenOAuthPopupRef.current && !qwenOAuthPopupRef.current.closed) qwenOAuthPopupRef.current.close();
            qwenOAuthPopupRef.current = null;
            setShowOAuthModal(false);
          }}
        />
      ) : providerId === "qwen-cli" ? (
        showOAuthModal && <QwenOAuthModal
          isOpen={showOAuthModal}
          popupRef={qwenOAuthPopupRef}
          onSuccess={handleOAuthSuccess}
          onClose={() => {
            if (qwenOAuthPopupRef.current && !qwenOAuthPopupRef.current.closed) qwenOAuthPopupRef.current.close();
            qwenOAuthPopupRef.current = null;
            setShowOAuthModal(false);
          }}
        />
      ) : providerId === "kiro" ? (
        <KiroOAuthWrapper
          isOpen={showOAuthModal}
          providerInfo={providerInfo}
          onSuccess={handleOAuthSuccess}
          onClose={() => setShowOAuthModal(false)}
        />
      ) : providerId === "cursor" ? (
        <CursorAuthModal
          isOpen={showOAuthModal}
          onSuccess={handleOAuthSuccess}
          onClose={() => setShowOAuthModal(false)}
        />
      ) : providerId === "gitlab" ? (
        <GitLabAuthModal
          isOpen={showOAuthModal}
          providerInfo={providerInfo}
          onSuccess={handleOAuthSuccess}
          onClose={() => setShowOAuthModal(false)}
        />
      ) : (
        <OAuthModal
          isOpen={showOAuthModal}
          provider={providerId}
          providerInfo={providerInfo}
          reconnectConnectionId={reconnectConnectionId}
          onSuccess={handleOAuthSuccess}
          onClose={closeOAuthModal}
        />
      )}

      {/* Xiaomi Desktop: auto-import local credentials modal */}
      <XiaomiMimoAuthModal
        isOpen={showXiaomiMimoModal}
        onSuccess={handleOAuthSuccess}
        onClose={() => setShowXiaomiMimoModal(false)}
      />
      {providerId === "iflow" && (
        <IFlowCookieModal
          isOpen={showIFlowCookieModal}
          onSuccess={handleIFlowCookieSuccess}
          onClose={() => setShowIFlowCookieModal(false)}
        />
      )}
      <AddApiKeyModal
        isOpen={showAddApiKeyModal}
        provider={providerId}
        providerName={providerInfo.name}
        isCompatible={isCompatible}
        isAnthropic={isAnthropicCompatible}
        authType={providerInfo?.authType}
        authHint={providerInfo?.authHint}
        website={providerInfo?.website}
        proxyPools={proxyPools}
        error={addConnectionError}
        existingNames={connections.map((c) => c.name).filter(Boolean)}
        onSave={handleSaveApiKey}
        onBulkDone={fetchConnections}
        onClose={() => {
          setAddConnectionError("");
          setShowAddApiKeyModal(false);
        }}
      />
      <EditConnectionModal
        isOpen={showEditModal}
        connection={selectedConnection}
        proxyPools={proxyPools}
        onSave={handleUpdateConnection}
        onReconnect={supportsReconnect && OAUTH_RECONNECT_PROVIDERS.has(providerId) ? handleReconnect : undefined}
        onClose={() => setShowEditModal(false)}
      />
      {isCompatible && (
        <EditCompatibleNodeModal
          isOpen={showEditNodeModal}
          node={providerNode}
          onSave={handleUpdateNode}
          onClose={() => setShowEditNodeModal(false)}
          isAnthropic={isAnthropicCompatible}
        />
      )}
      {!isCompatible && (
        <AddCustomModelModal
          isOpen={showAddCustomModel}
          providerAlias={providerStorageAlias}
          providerDisplayAlias={providerDisplayAlias}
          onSave={async (modelId, type, caps, transport, tokenLimits) => {
            await handleAddCustomModel(modelId, type, providerStorageAlias, caps, transport, tokenLimits);
            setShowAddCustomModel(false);
          }}
          onClose={() => setShowAddCustomModel(false)}
        />
      )}

      {providerId === "codex" && (
        <BulkImportCodexModal
          isOpen={showBulkImportCodex}
          onClose={() => setShowBulkImportCodex(false)}
          onSuccess={fetchConnections}
        />
      )}

      {providerId === "grok-cli" && (
        <BulkImportGrokCliModal
          isOpen={showBulkImportGrokCli}
          onClose={() => setShowBulkImportGrokCli(false)}
          onSuccess={fetchConnections}
        />
      )}

      {scheduleConnection && (
        <AutoPingScheduleModal
          isOpen={!!scheduleConnection}
          onClose={() => setScheduleConnection(null)}
          connection={scheduleConnection}
          reactive={autoPing.connections[scheduleConnection.id] === true}
          schedule={autoPing.schedules?.[scheduleConnection.id] || null}
          onSave={(result) => handleSaveAutoPing(scheduleConnection.id, result)}
        />
      )}

      {/* AG Risk Confirmation Modal */}
      <ConfirmModal
        isOpen={showAgRiskModal}
        onClose={() => setShowAgRiskModal(false)}
        onConfirm={handleAgRiskConfirm}
        title="Risk Notice"
        message={providerInfo?.deprecationNotice}
        confirmText="I Understand, Continue"
        cancelText="Cancel"
        variant="danger"
      />

      {/* Confirm Modal */}
      <ConfirmModal
        isOpen={!!confirmState}
        onClose={() => setConfirmState(null)}
        onConfirm={confirmState?.onConfirm}
        title={confirmState?.title || "Confirm"}
        message={confirmState?.message}
        variant="danger"
      />
    </div>
  );
}
