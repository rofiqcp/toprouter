"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { consumeChat } from "@/shared/utils/consumeChat";
import { readDashboard } from "@/shared/utils/dashboardReads";
import { buildModelGroups } from "@/shared/utils/selectableModels";
import { Badge, Button } from "@/shared/components";
import { getModelsByProviderId } from "@/shared/constants/models";
import { AI_PROVIDERS, isAnthropicCompatibleProvider, isOpenAICompatibleProvider, resolveProviderId } from "@/shared/constants/providers";

const STORAGE_KEYS = {
  sessions: "basic-chat.sessions",
  activeSessionId: "basic-chat.activeSessionId",
  activeProviderId: "basic-chat.activeProviderId",
  draft: "basic-chat.draft",
};

function createId() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return `chat_${Date.now()}_${Math.random().toString(16).slice(2)}`;
}

function safeParse(value, fallback) {
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

function textValue(value) {
  if (typeof value === "string") return value;
  if (value == null) return "";
  if (Array.isArray(value)) return value.map(textValue).filter(Boolean).join(" ");
  if (typeof value === "object") {
    if (typeof value.message === "string") return value.message;
    if (typeof value.error === "string") return value.error;
    try {
      return JSON.stringify(value);
    } catch {
      return String(value);
    }
  }
  return String(value);
}

function humanize(value = "") {
  return String(value)
    .replace(/[-_]/g, " ")
    .replace(/\b\w/g, (char) => char.toUpperCase())
    .trim() || "Unknown";
}

function formatRelativeTime(value) {
  if (!value) return "Now";
  const time = new Date(value).getTime();
  if (Number.isNaN(time)) return "Now";
  const diffMinutes = Math.max(1, Math.round((Date.now() - time) / 60000));
  if (diffMinutes < 60) return `${diffMinutes}m`;
  const diffHours = Math.round(diffMinutes / 60);
  if (diffHours < 24) return `${diffHours}h`;
  return `${Math.round(diffHours / 24)}d`;
}

function makeSessionTitle(text = "") {
  const normalized = textValue(text).replace(/\s+/g, " ").trim();
  if (!normalized) return "New chat";
  return normalized.length > 52 ? `${normalized.slice(0, 52).trimEnd()}…` : normalized;
}

function buildUserContent(message) {
  const text = textValue(message.content).trim();
  const attachments = Array.isArray(message.attachments) ? message.attachments : [];

  if (attachments.length === 0) return text;

  const content = [];
  if (text) content.push({ type: "text", text });

  for (const attachment of attachments) {
    if (attachment?.dataUrl) {
      content.push({ type: "image_url", image_url: { url: attachment.dataUrl } });
    }
  }

  return content.length > 0 ? content : text;
}

async function fileToDataUrl(file) {
  return await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(reader.error || new Error("Failed to read file"));
    reader.readAsDataURL(file);
  });
}

function cloneSession(session) {
  return {
    ...session,
    messages: Array.isArray(session.messages) ? session.messages.map((message) => ({ ...message })) : [],
  };
}

// Groups are per provider. Connection names such as "Account 1" belong to the
// account, not to the provider, so they must never label a model group.
function getProviderLabel(connection) {
  const providerId = connection?.provider || connection?.id;
  const known = AI_PROVIDERS[providerId]?.name;
  if (known) return known;
  const isNode = isOpenAICompatibleProvider(providerId) || isAnthropicCompatibleProvider(providerId);
  const name = connection?.name;
  if (isNode && name && !/^account\s*\d*$/i.test(name)) return name;
  return humanize(providerId || "provider");
}

// Combos always come first, then providers alphabetically.
function sortGroups(groups) {
  const rank = (group) => (group.providerId === "catalog:combo" ? 0 : 1);
  return groups.sort((a, b) => rank(a) - rank(b) || a.providerName.localeCompare(b.providerName));
}

function normalizeStaticModel(model, connection) {
  if (!model?.id) return null;
  return {
    id: `${connection.provider}/${model.id}`,
    requestModel: `${connection.provider}/${model.id}`,
    name: model.name || model.id,
    providerId: connection.provider,
    providerName: getProviderLabel(connection),
    source: "static",
  };
}

function normalizeLiveModel(model, connection) {
  const rawId = typeof model === "string" ? model : model?.id || model?.name || model?.model || "";
  if (!rawId) return null;

  const displayName = typeof model === "string"
    ? model
    : model?.name || model?.displayName || rawId;

  let requestModel = rawId;
  const isCompatible = isOpenAICompatibleProvider(connection.provider) || isAnthropicCompatibleProvider(connection.provider);
  if (isCompatible && !rawId.includes("/")) {
    requestModel = `${connection.provider}/${rawId}`;
  }

  return {
    id: requestModel,
    requestModel,
    name: displayName,
    providerId: connection.provider,
    providerName: getProviderLabel(connection),
    source: "live",
  };
}

function parseProviderModelsPayload(data) {
  if (Array.isArray(data?.models)) return data.models;
  if (Array.isArray(data?.data)) return data.data;
  if (Array.isArray(data?.results)) return data.results;
  if (Array.isArray(data)) return data;
  return [];
}

function dedupeModels(models) {
  const map = new Map();
  for (const model of models) {
    if (!model?.id) continue;
    if (!map.has(model.id)) map.set(model.id, model);
  }
  return Array.from(map.values());
}

export default function BasicChatPageClient() {
  const [providerGroups, setProviderGroups] = useState([]);
  const [modelFetching, setModelFetching] = useState({});
  const modelFetchBusy = useRef(new Set());
  const [loadingData, setLoadingData] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [sessions, setSessions] = useState([]);
  const [activeSessionId, setActiveSessionId] = useState("");
  const [activeProviderId, setActiveProviderId] = useState("");
  const [activeModelId, setActiveModelId] = useState("");
  const [draft, setDraft] = useState("");
  const [keyOpen, setKeyOpen] = useState(false);
  const [keyPresent, setKeyPresent] = useState(false);
  const keyInput = useRef(null);
  const historyToggle = useRef(null);
  const scrollBox = useRef(null);
  const follow = useRef(true);
  const [attachments, setAttachments] = useState([]);
  const [isSending, setIsSending] = useState(false);
  const [streamingMessageId, setStreamingMessageId] = useState("");
  const [streamingText, setStreamingText] = useState("");
  const [isHydrated, setIsHydrated] = useState(false);
  const [modelMenuOpen, setModelMenuOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const fileInputRef = useRef(null);
  const abortRef = useRef(null);
  const initializedRef = useRef(false);
  const modelMenuRef = useRef(null);
  const historyMenuRef = useRef(null);

  useEffect(() => {
    const animation = requestAnimationFrame(() => {
      try {
        const saved = safeParse(localStorage.getItem(STORAGE_KEYS.sessions), []);
        setSessions(Array.isArray(saved) ? saved.filter(x => x?.id).map(session => ({
          ...session, messages: Array.isArray(session.messages) ? session.messages.map(m =>
            m.status === "streaming" ? {...m, status:"stopped"} : m) : []
        })) : []);
        setActiveSessionId(localStorage.getItem(STORAGE_KEYS.activeSessionId) || "");
        setActiveProviderId(localStorage.getItem(STORAGE_KEYS.activeProviderId) || "");
        setDraft(localStorage.getItem(STORAGE_KEYS.draft) || "");
      } catch { /* allow private browsing without persistence */ }
      setIsHydrated(true);
    });
    return () => {cancelAnimationFrame(animation);abortRef.current?.abort();};
  }, []);

  useEffect(() => {
    let cancelled = false;

    async function loadData() {
      setLoadingData(true);
      setLoadError("");

      try {
        // A cold provider list can be empty even if the local model catalog is
        // healthy. Never return early; continue to the local model fallback.
        let connections = [], allConnections = [];
        const providerAbort = new AbortController();
        const providerTimeout = setTimeout(() => providerAbort.abort(), 4000);
        try {
          const providersRes = await fetch("/api/providers", {
            cache: "no-store", signal: providerAbort.signal,
          });
          if (providersRes.ok) {
            const providersData = await providersRes.json().catch(() => ({}));
            allConnections = providersData.connections || [];
            connections = Array.isArray(providersData.connections)
              ? providersData.connections.filter((connection) => connection?.isActive !== false)
              : [];
          }
        } catch { /* local /v1/models remains the fallback */ }
        finally { clearTimeout(providerTimeout); }

        const providerMap = new Map();

        for (const connection of connections) {
          const providerId = connection.provider || connection.id;
          const providerName = getProviderLabel(connection);
          const providerType = isOpenAICompatibleProvider(providerId)
            ? "openai-compatible"
            : isAnthropicCompatibleProvider(providerId)
              ? "anthropic-compatible"
              : providerId;

          if (!providerMap.has(providerId)) {
            providerMap.set(providerId, {
              providerId,
              providerName,
              providerType,
              connections: [],
              models: [],
            });
          }

          const group = providerMap.get(providerId);
          group.providerName = group.providerName || providerName;
          group.providerType = group.providerType || providerType;
          group.connections.push(connection);

          const staticModels = getModelsByProviderId(providerId)
            .map((model) => normalizeStaticModel(model, connection))
            .filter(Boolean);
          group.models.push(...staticModels);
        }

        // Static catalog must render immediately; never make chat startup wait
        // for dozens of upstream /models calls. Live discovery is opt-in per
        // provider from the model picker, one connection at a time.
        const normalized = Array.from(providerMap.values())
          .map((group) => ({
            ...group,
            models: dedupeModels(group.models).sort((a, b) => a.name.localeCompare(b.name)),
          }))
          ;
        sortGroups(normalized);

        if (!cancelled) setProviderGroups(normalized);

        // The public inference endpoint requires an API key. For a dashboard
        // session reuse the same authenticated catalog sources as the Combo picker.
        try {
          // /v1/models is the external, combos-only list; the dashboard always
          // builds the full catalog from its own authenticated sources.
          let catalog;
          if (!cancelled) {
            const local = url => readDashboard(url, 10000, 4000).catch(() => ({}));
            const [list, custom, disabled, nodes, aliases, openCodeLive] = await Promise.all([
              local("/api/combos"), local("/api/models/custom"), local("/api/models/disabled"),
              local("/api/provider-nodes"), local("/api/models/alias"),
              // OpenCode Free has no connection row; its live catalog replaces the retired static list.
              local("/api/providers/opencode/models"),
            ]);
            if (cancelled) return;
            const groups = buildModelGroups({
              connections, allConnections, customModels: custom.models, disabledModels: disabled.disabled,
              providerNodes: nodes.nodes, modelAliases: aliases.aliases,
              liveModels: Array.isArray(openCodeLive?.models) && openCodeLive.models.length ? { opencode: openCodeLive.models } : {},
            });
            const data = (list.combos || []).filter(c => !c.kind || c.kind === "llm")
              .map(c => ({id:c.name, owned_by:"combo"}));
            for (const [owner, group] of Object.entries(groups)) {
              for (const model of group.models) {
                if (!model.isPlaceholder && model.value) data.push({id:model.value, owned_by:group.alias || owner});
              }
            }
            catalog = {data};
          }
          if (catalog?.data && Array.isArray(catalog.data) && !cancelled) {
            const providers = new Map(normalized.map(group => [group.providerId, { ...group, models: [...group.models] }]));
            const counts = new Map();
            for (const entry of catalog.data) {
              const rawId = typeof entry?.id === "string" ? entry.id : "";
              if (!rawId || rawId.length > 200) continue;
              const kind = entry.kind;
              if (kind && !["llm", "chat", "text"].includes(kind)) continue;
              const owner = String(entry.owned_by || "gateway").slice(0, 64);
              const cap = owner === "combo" ? Infinity : owner === "custom" ? 50 : 35;
              const count = counts.get(owner) || 0;
              if (count >= cap) continue;
              counts.set(owner, count + 1);
              const resolved = resolveProviderId(owner);
              const id = owner === "combo" ? "catalog:combo"
                : providers.has(resolved) ? resolved : "catalog:" + owner;
              if (!providers.has(id)) providers.set(id, {
                providerId: id,
                providerName: owner === "combo" ? "Combos" : (AI_PROVIDERS[resolved]?.name || humanize(owner)),
                providerType: "gateway", connections: [], models: [],
              });
              providers.get(id).models.push({
                id: rawId, requestModel: rawId, name: rawId,
                providerId: id, providerName: providers.get(id).providerName, source: "gateway",
              });
            }
            const groups = sortGroups([...providers.values()]
              .map(group => ({...group, models:dedupeModels(group.models)}))
              .filter(group => group.models.length > 0));
            setProviderGroups(groups);
            if (!groups.length) setLoadError("No chat models available in the current gateway.");
          }
        } catch {
          // Local gateway catalog may be offline; already captured static
          // models remain selectable without blocking the UI.
        }
      } catch (error) {
        if (!cancelled) {
          setLoadError(textValue(error?.message) || "Failed to load providers/models.");
          setProviderGroups([]);
        }
      } finally {
        if (!cancelled) setLoadingData(false);
      }
    }

    loadData();
    return () => {
      cancelled = true;
    };
  }, []);

  const fetchLiveModels = async (providerId) => {
    if (!providerId || modelFetchBusy.current.has(providerId)) return;
    const group = providerGroups.find(item => item.providerId === providerId);
    const connection = group?.connections?.[0];
    if (!connection) return;
    modelFetchBusy.current.add(providerId);
    setModelFetching(prev => ({ ...prev, [providerId]: "loading" }));
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 8000);
      let response, data;
      try {
        response = await fetch("/api/providers/" + encodeURIComponent(connection.id) + "/models", {
          signal: controller.signal, cache: "no-store",
        });
        data = await response.json().catch(() => ({}));
      } finally { clearTimeout(timer); }
      if (!response.ok) throw new Error("Live provider models unavailable (HTTP " + response.status + ")");
      const live = parseProviderModelsPayload(data)
        .map(model => normalizeLiveModel(model, connection)).filter(Boolean);
      setProviderGroups(previous => previous.map(item => item.providerId !== providerId ? item : ({
        ...item,
        models: dedupeModels([...item.models, ...live]).sort((a,b)=>a.name.localeCompare(b.name)),
      })));
      setModelFetching(prev => ({ ...prev, [providerId]: "ready" }));
    } catch {
      // The static provider catalog remains available, even if the upstream
      // is offline or refuses /models. Don't leak account details into logs.
      setModelFetching(prev => ({ ...prev, [providerId]: "unavailable" }));
    } finally {
      modelFetchBusy.current.delete(providerId);
    }
  };

  useEffect(() => {
    const handleClickOutside = (event) => {
      if (modelMenuRef.current && !modelMenuRef.current.contains(event.target)) {
        setModelMenuOpen(false);
      }
      if (historyMenuRef.current && !historyMenuRef.current.contains(event.target) && !historyToggle.current?.contains(event.target)) {
        setHistoryOpen(false);
      }
    };

    document.addEventListener("mousedown", handleClickOutside);
    const closeMenus = e => {
      if (e.key === "Escape") {setHistoryOpen(false);setModelMenuOpen(false);setKeyOpen(false);}
    };
    document.addEventListener("keydown", closeMenus);
    return () => { document.removeEventListener("mousedown", handleClickOutside); document.removeEventListener("keydown",closeMenus); };
  }, []);

  const modelIndex = useMemo(() => {
    const map = new Map();
    for (const group of providerGroups) {
      for (const model of group.models) {
        map.set(model.id, {
          ...model,
          providerId: group.providerId,
          providerName: group.providerName,
        });
      }
    }
    return map;
  }, [providerGroups]);

  const activeProviderGroup = useMemo(() => {
    return providerGroups.find((group) => group.providerId === activeProviderId) || providerGroups[0] || null;
  }, [providerGroups, activeProviderId]);

  const activeModel = useMemo(() => {
    if (activeModelId && modelIndex.has(activeModelId)) return modelIndex.get(activeModelId);
    if (activeSessionId) {
      const session = sessions.find((item) => item.id === activeSessionId);
      if (session?.modelId && modelIndex.has(session.modelId)) return modelIndex.get(session.modelId);
    }
    return activeProviderGroup?.models?.[0] || null;
  }, [activeModelId, modelIndex, activeProviderGroup, sessions, activeSessionId]);

  const currentSession = useMemo(() => sessions.find((session) => session.id === activeSessionId) || null, [sessions, activeSessionId]);
  const currentMessages = currentSession?.messages || [];
  const sessionItems = useMemo(() => [...sessions].sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()), [sessions]);
  const canSend = !loadingData && !isSending && !!activeModel && (draft.trim().length > 0 || attachments.length > 0);

  useEffect(() => {
    if (!isHydrated) return;
    try {
      globalThis.localStorage.setItem(STORAGE_KEYS.sessions, JSON.stringify(sessions));
      globalThis.localStorage.setItem(STORAGE_KEYS.activeSessionId, activeSessionId);
      globalThis.localStorage.setItem(STORAGE_KEYS.activeProviderId, activeProviderId);

    } catch {
      // Ignore storage errors.
    }
  }, [isHydrated, sessions, activeSessionId, activeProviderId]);
  useEffect(() => {
    if (!isHydrated) return;
    try { localStorage.setItem(STORAGE_KEYS.draft, draft); } catch { /* Storage disabled */ }
  }, [isHydrated, draft]);
  useEffect(() => { follow.current = true; }, [activeSessionId]);
  useEffect(() => {
    const node = scrollBox.current;
    if (node && follow.current) node.scrollTop = node.scrollHeight;
  }, [activeSessionId, streamingText, currentSession]);

  useEffect(() => {
    if (!isHydrated || loadingData || initializedRef.current) return;
    const ready = providerGroups.filter(group => group.models.length > 0);
    if (!ready.length) return;

    const savedProvider = ready.find((group) => group.providerId === activeProviderId) || ready[0];
    const savedModel = activeModelId && modelIndex.has(activeModelId)
      ? modelIndex.get(activeModelId)
      : savedProvider.models[0];

    if (sessions.length > 0) {
      const session = sessions.find((item) => item.id === activeSessionId) || sessions[0];
      const sessionModel = session?.modelId && modelIndex.has(session.modelId)
        ? modelIndex.get(session.modelId)
        : savedModel;
      initializedRef.current = true;
      queueMicrotask(() => {
        setActiveSessionId(session.id);
        setActiveProviderId(sessionModel?.providerId || savedProvider.providerId);
        setActiveModelId(sessionModel?.id || savedModel.id);
      });
      return;
    }

    const session = {
      id: createId(),
      title: "New chat",
      providerId: savedProvider.providerId,
      providerName: savedProvider.providerName,
      modelId: savedModel.id,
      modelName: savedModel.name,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      messages: [],
    };

    initializedRef.current = true;
    queueMicrotask(() => {
      setSessions([session]);
      setActiveSessionId(session.id);
      setActiveProviderId(savedProvider.providerId);
      setActiveModelId(savedModel.id);
    });
  }, [isHydrated, loadingData, providerGroups, modelIndex, sessions, activeSessionId, activeProviderId, activeModelId]);

  const updateSession = (sessionId, updater) => {
    setSessions((prev) => prev.map((session) => (session.id === sessionId ? updater(cloneSession(session)) : session)));
  };

  const ensureSessionForModel = (model) => {
    if (!model) return null;
    return {
      id: createId(),
      title: "New chat",
      providerId: model.providerId,
      providerName: model.providerName,
      modelId: model.id,
      modelName: model.name,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      messages: [],
    };
  };

  const handleNewChat = () => {
    if (!activeModel) return;
    const session = ensureSessionForModel(activeModel);
    if (!session) return;
    setSessions((prev) => [session, ...prev]);
    setActiveSessionId(session.id);
    setActiveProviderId(session.providerId);
    setActiveModelId(session.modelId);
    setDraft("");
    setAttachments([]);
    setStreamingMessageId("");
    setStreamingText("");
  };

  const handleSelectSession = (sessionId) => {
    const session = sessions.find((item) => item.id === sessionId);
    if (!session) return;
    setActiveSessionId(sessionId);
    setActiveProviderId(session.providerId || activeProviderId);
    setActiveModelId(session.modelId || activeModelId);
    setHistoryOpen(false);
  };

  const handleDeleteCurrentChat = () => {
    if (!activeSessionId) return;
    const nextSessions = sessions.filter((session) => session.id !== activeSessionId);
    const fallback = nextSessions[0] || null;
    setSessions(nextSessions);
    if (fallback) {
      setActiveSessionId(fallback.id);
      setActiveProviderId(fallback.providerId);
      setActiveModelId(fallback.modelId);
    } else {
      setActiveSessionId("");
      setActiveProviderId("");
      setActiveModelId("");
    }
  };

  const handleSelectProvider = (providerId) => {
    const group = providerGroups.find((item) => item.providerId === providerId);
    if (!group || group.models.length === 0) return;
    const nextModel = group.models[0];

    const current = sessions.find((session) => session.id === activeSessionId);
    if (current && current.messages.length > 0) {
      const session = ensureSessionForModel(nextModel);
      if (!session) return;
      setSessions((prev) => [session, ...prev]);
      setActiveSessionId(session.id);
    } else if (current) {
      setSessions((prev) => prev.map((item) => (item.id === current.id ? {
        ...item,
        providerId: group.providerId,
        providerName: group.providerName,
        modelId: nextModel.id,
        modelName: nextModel.name,
      } : item)));
      setActiveSessionId(current.id);
    }

    setActiveProviderId(group.providerId);
    setActiveModelId(nextModel.id);
    setModelMenuOpen(false);
  };

  const handleSelectModel = (modelId) => {
    const model = modelIndex.get(modelId);
    if (!model) return;

    const current = sessions.find((session) => session.id === activeSessionId);
    if (current && current.messages.length > 0) {
      const session = ensureSessionForModel(model);
      if (!session) return;
      setSessions((prev) => [session, ...prev]);
      setActiveSessionId(session.id);
    } else if (current) {
      setSessions((prev) => prev.map((item) => (item.id === current.id ? {
        ...item,
        providerId: model.providerId,
        providerName: model.providerName,
        modelId: model.id,
        modelName: model.name,
      } : item)));
      setActiveSessionId(current.id);
    } else {
      const session = ensureSessionForModel(model);
      if (!session) return;
      setSessions((prev) => [session, ...prev]);
      setActiveSessionId(session.id);
    }

    setActiveProviderId(model.providerId);
    setActiveModelId(model.id);
    setModelMenuOpen(false);
  };

  const handleAttachFiles = async (event) => {
    const files = Array.from(event.target.files || []);
    if (files.length === 0) return;

    const images = files.filter((file) => file.type.startsWith("image/"));
    if (images.length === 0) {
      event.target.value = "";
      return;
    }

    const converted = await Promise.all(images.map(async (file) => ({
      id: createId(),
      name: file.name,
      type: file.type,
      size: file.size,
      dataUrl: await fileToDataUrl(file),
    })));

    setAttachments((prev) => [...prev, ...converted]);
    event.target.value = "";
  };

  const removeAttachment = (attachmentId) => {
    setAttachments((prev) => prev.filter((attachment) => attachment.id !== attachmentId));
  };

  const handleStop = () => {
    abortRef.current?.abort();
  };

  const finalizeSessionTitle = (sessionId, titleSeed) => {
    const title = makeSessionTitle(titleSeed);
    updateSession(sessionId, (session) => ({
      ...session,
      title: session.title === "New chat" ? title : session.title,
      updatedAt: new Date().toISOString(),
    }));
  };

  const sendMessage = async () => {
    const model = activeModel || activeProviderGroup?.models?.[0] || null;
    if (!model || abortRef.current || loadingData) return;
    const key = keyInput.current?.value.trim();
    setLoadError("");
    setKeyOpen(false);
    follow.current = true;

    const userText = draft.trim();
    if (!userText && attachments.length === 0) return;

    let sessionId = activeSessionId;
    let session = sessions.find((item) => item.id === sessionId);
    if (!session) {
      session = ensureSessionForModel(model);
      if (!session) return;
      sessionId = session.id;
      setSessions((prev) => [session, ...prev]);
      setActiveSessionId(sessionId);
    }

    const userMessage = {
      id: createId(),
      role: "user",
      content: userText,
      attachments: attachments.map((attachment) => ({
        id: attachment.id,
        name: attachment.name,
        type: attachment.type,
        dataUrl: attachment.dataUrl,
      })),
      createdAt: new Date().toISOString(),
    };

    const assistantMessageId = createId();
    const assistantMessage = {
      id: assistantMessageId,
      role: "assistant",
      content: "",
      createdAt: new Date().toISOString(),
      status: "streaming",
    };

    const nextMessages = [...(session.messages || []), userMessage, assistantMessage];
    setSessions((prev) => prev.map((item) => (item.id === sessionId ? {
      ...item,
      providerId: model.providerId,
      providerName: model.providerName,
      modelId: model.id,
      modelName: model.name,
      messages: nextMessages,
      updatedAt: new Date().toISOString(),
      title: item.title === "New chat" ? makeSessionTitle(userText) : item.title,
    } : item)));
    setDraft("");
    setAttachments([]);
    setIsSending(true);
    setStreamingMessageId(assistantMessageId);
    setStreamingText("");
    abortRef.current?.abort();
    abortRef.current = new AbortController();

    const requestMessages = nextMessages
      .filter((message, index) => message.role === "assistant"
        ? message.id !== assistantMessageId && message.status !== "error" && !!message.content
        : nextMessages[index+1]?.status !== "error")
      .map((message) => ({
        role: message.role,
        content: message.role === "user" ? buildUserContent(message) : message.content,
      }));

    let answer = "", frame = 0;
    const finish = (status, content) => updateSession(sessionId, current => ({
      ...current,
      messages: current.messages.map(m => m.id === assistantMessageId ? {...m, status, content} : m),
      updatedAt: new Date().toISOString(),
    }));
    const controller = abortRef.current;
    const timeout = setTimeout(() => controller.abort("timeout"), 600000);
    try {
      const response = await fetch("/v1/chat/completions", {
        method: "POST", redirect:"error",
        headers: {
          "Content-Type":"application/json", Accept:"text/event-stream",
          ...(key ? {Authorization:"Bearer " + key} : {}),
        },
        body:JSON.stringify({model:model.requestModel || model.id, messages:requestMessages, stream:true}),
        signal:controller.signal,
      });
      if (response.status === 401) {
        setKeyOpen(true);
        throw Error("Enter a valid TopRouter API key and send again.");
      }
      if (!response.ok) throw Error("Chat request failed (HTTP " + response.status + ").");
      await consumeChat(response, chunk => {
        answer += chunk;
        if (!frame) frame = requestAnimationFrame(() => {frame = 0;setStreamingText(answer);});
      });
      if (!answer) throw Error("No text returned by the model.");
      finish("done",answer);
      finalizeSessionTitle(sessionId,userText);
    } catch (error) {
      const stopped = controller.signal.aborted && controller.signal.reason !== "timeout";
      const reason = controller.signal.reason === "timeout" ? "Chat timed out." : error.message;
      finish(stopped ? "stopped" : "error", answer || (stopped ? "Stopped" : "Request failed"));
      if (!stopped) setLoadError(reason);
      if (!answer) {
        setDraft(current => current || userText);
        setAttachments(current => current.length ? current : userMessage.attachments);
      }
    } finally {
      clearTimeout(timeout);
      cancelAnimationFrame(frame);
      setIsSending(false);
      setStreamingMessageId("");
      setStreamingText("");
      abortRef.current = null;
    }
  };

  const handleKeyDown = (event) => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      if (canSend) sendMessage();
    }
  };

  const modelLabel = activeModel ? `${activeModel.name}` : "Select model";
  const modelSubLabel = activeModel ? activeModel.requestModel : "Choose from connected providers";

  return (
    <div className="relative flex-1 flex flex-col h-full min-h-0 min-w-0 bg-bg text-text-main overflow-hidden">
      <div className="relative mx-auto flex flex-1 h-full min-h-0 w-full max-w-4xl flex-col">
        <div className="flex shrink-0 items-center justify-between gap-3 px-4 py-3 lg:px-6">
          <div ref={modelMenuRef} className="relative min-w-0 flex-1">
            <button
              type="button"
              aria-expanded={modelMenuOpen}
              aria-haspopup="menu"
              aria-controls="chat-model-menu"
              onClick={() => setModelMenuOpen((value) => !value)}
              className="flex max-w-full items-center gap-3 rounded-2xl border border-border bg-surface-2 px-2 sm:px-4 py-3 text-left transition hover:bg-surface-3"
            >
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="truncate text-sm font-semibold text-text-main">{modelLabel}</span>
                  <span className="material-symbols-outlined text-[18px] text-text-muted">expand_more</span>
                </div>
                <p className="truncate text-xs text-text-muted">{modelSubLabel}</p>
              </div>
            </button>

            {modelMenuOpen ? (
              <div id="chat-model-menu" role="menu" className="absolute left-0 top-[calc(100%+10px)] z-30 w-[min(520px,calc(100vw-4rem))] overflow-hidden rounded-[20px] border border-border bg-surface shadow-[var(--lg-shadow)]">
                <div className="border-b border-border px-4 py-3">
                  <p className="text-xs uppercase tracking-[0.22em] text-text-muted">Models</p>
                  <p className="text-sm text-text-muted">Only from connected providers</p>
                </div>
                <div className="max-h-[60vh] overflow-y-auto p-2 custom-scrollbar">
                  {providerGroups.map((group) => (
                    <div key={group.providerId} className="model-group mb-2 rounded-[16px] border border-border bg-surface-2 p-2">
                      <div className="flex items-center justify-between px-2 py-2">
                        <p className="text-sm font-semibold text-text-main">{group.providerName}</p>
                        <div className="flex items-center gap-2">
                          <Badge size="sm" variant="default">{group.models.length}</Badge>
                          {group.connections.length > 0 && <button type="button" onClick={() => fetchLiveModels(group.providerId)}
                            disabled={modelFetching[group.providerId] === "loading"}
                            className="rounded-md border border-border px-2 py-1 text-[11px] text-primary disabled:opacity-40"
                            title="Fetch live models for this provider only">
                            {modelFetching[group.providerId] === "loading" ? "Loading..." : "Refresh"}
                          </button>}
                        </div>
                      </div>
                      {modelFetching[group.providerId] === "unavailable" && (
                        <p className="px-2 pb-2 text-xs text-amber-300">Live list unavailable. Static models, if any, remain usable.</p>
                      )}
                      <div className="grid gap-2 sm:grid-cols-2">
                        {group.models.map((model) => {
                          const isActive = model.id === activeModelId;
                          return (
                            <button
                              key={model.id}
                              type="button"
                              onClick={() => handleSelectModel(model.id)}
                              className={`rounded-[14px] border px-3 py-3 text-left transition ${isActive ? "border-primary/40 bg-primary/10" : "border-border bg-surface-2 hover:bg-surface-2"}`}
                            >
                              <div className="flex items-start justify-between gap-3">
                                <div className="min-w-0">
                                  <p className="truncate text-sm font-medium text-text-main">{model.name}</p>
                                  <p className="truncate text-[11px] text-text-muted">{model.requestModel}</p>
                                </div>
                                {isActive ? <span className="material-symbols-outlined text-[18px] text-blue-300">check_circle</span> : null}
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              ref={historyToggle}
              aria-expanded={historyOpen}
              aria-haspopup="dialog"
              aria-controls="chat-history-menu"
              onClick={() => setHistoryOpen((value) => !value)}
              className="rounded-2xl border border-border bg-surface-2 px-2 sm:px-4 py-3 text-sm text-text-main transition hover:bg-surface-3"
            >
              History
            </button>
            <Button variant="ghost" size="sm" icon="delete" onClick={handleDeleteCurrentChat} disabled={isSending || !activeSessionId || sessions.length === 0}>
              Clear
            </Button>
          </div>
        </div>

        {historyOpen ? (
          <div id="chat-history-menu" ref={historyMenuRef} role="dialog" aria-label="Recent chats" className="absolute right-4 top-[72px] z-20 w-[min(360px,calc(100vw-4rem))] rounded-[20px] border border-border bg-surface p-2 shadow-[var(--lg-shadow)] lg:right-6">
            <div className="px-3 py-2">
              <p className="text-xs uppercase tracking-[0.22em] text-text-muted">Recent chats</p>
            </div>
            <div className="max-h-[48vh] space-y-2 overflow-y-auto p-1 custom-scrollbar">
              {sessionItems.length === 0 ? (
                <div className="rounded-[16px] border border-dashed border-border bg-surface-2 p-4 text-sm text-text-muted">
                  No conversations yet.
                </div>
              ) : sessionItems.map((session) => {
                const isActive = session.id === activeSessionId;
                const latestMessage = [...(session.messages || [])].reverse().find((message) => message.role === "user") || session.messages?.[0];
                return (
                  <button
                    key={session.id}
                    type="button"
                    onClick={() => handleSelectSession(session.id)}
                    className={`w-full rounded-[16px] border px-3 py-3 text-left transition ${isActive ? "border-primary/40 bg-primary/10" : "border-border bg-surface-2 hover:bg-surface-2"}`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium text-text-main">{session.title}</p>
                        <p className="mt-1 truncate text-xs text-text-muted">{textValue(latestMessage?.content) || "Empty chat"}</p>
                      </div>
                      <span className="text-[10px] text-text-muted shrink-0">{formatRelativeTime(session.updatedAt)}</span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        ) : null}

        {loadError ? (
          <div className="mt-4 rounded-[18px] border border-rose-500/20 bg-rose-500/10 px-4 py-3 text-rose-100">
            <div className="flex items-start gap-3">
              <span className="material-symbols-outlined text-[20px]">error</span>
              <p className="text-sm leading-6">{loadError}</p>
            </div>
          </div>
        ) : null}

        <div className="flex flex-1 flex-col min-h-0">
          <div ref={scrollBox} onScroll={e=>{const n=e.currentTarget;follow.current=n.scrollHeight-n.scrollTop-n.clientHeight<64;}} className="flex-1 overflow-y-auto py-4 custom-scrollbar">
            {currentMessages.length === 0 ? (
              <div className="flex min-h-[50vh] items-center justify-center px-4 text-center">
                <div className="max-w-xl space-y-4">
                  <div className="mx-auto flex size-16 items-center justify-center rounded-[20px] border border-border bg-surface-2 text-text-main">
                    <span className="material-symbols-outlined text-[30px]">chat</span>
                  </div>
                  <div className="space-y-2">
                    <h2 className="text-2xl font-semibold text-text-main">Start a conversation</h2>
                    <p className="text-sm leading-6 text-text-main/60">
                      Simple chat interface to interact with any AI model from connected providers. Select a model and start chatting!
                    </p>
                  </div>
                </div>
              </div>
            ) : null}

            <div className="mx-auto flex w-full max-w-3xl flex-col gap-4 px-4">
              {currentMessages.map((message) => {
                const isUser = message.role === "user";
                const isAssistant = message.role === "assistant";
                const isStreaming = isAssistant && message.id === streamingMessageId && message.status === "streaming";
                const content = textValue(message.content) || (isStreaming ? streamingText : "");

                return (
                  <div key={message.id} className={`flex w-full ${isUser ? "justify-end" : "justify-start"} mb-6`}>
                    <div className={`max-w-[min(88%,42rem)] ${isUser ? "rounded-3xl bg-surface-2 px-5 py-3.5 text-text-main" : "text-text-main"}`}>
                      <div className="mb-1 flex items-center justify-between gap-3">
                        <span className="text-xs font-semibold">{isUser ? "You" : activeModel?.name || "Assistant"}</span>
                      </div>

                      {message.attachments?.length ? (
                        <div className="mb-3 grid grid-cols-2 gap-2 sm:grid-cols-3 mt-2">
                          {message.attachments.map((attachment) => (
                            <a key={attachment.id} href={attachment.dataUrl} target="_blank" rel="noreferrer" className="overflow-hidden rounded-[18px] border border-border bg-surface-2">
                              <img src={attachment.dataUrl} alt={attachment.name} className="h-28 w-full object-cover" loading="lazy" decoding="async" />
                            </a>
                          ))}
                        </div>
                      ) : null}

                      <div className="whitespace-pre-wrap [overflow-wrap:anywhere] break-words text-[15px] leading-7">
                        {content}
                        {isAssistant && isStreaming && !streamingText ? <span className="inline-block animate-pulse">▋</span> : null}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="shrink-0 pt-2">
            {attachments.length > 0 ? (
              <div className="mx-auto mb-3 flex w-full max-w-3xl flex-wrap gap-2 px-4">
                {attachments.map((attachment) => (
                  <div key={attachment.id} className="flex items-center gap-2 rounded-full border border-border bg-surface-2 px-3 py-2">
                    <span className="text-xs text-text-main max-w-[12rem] truncate">{attachment.name}</span>
                    <button type="button" onClick={() => removeAttachment(attachment.id)} className="text-text-muted hover:text-text-main" aria-label="Remove attachment">
                      <span className="material-symbols-outlined text-[18px]">close</span>
                    </button>
                  </div>
                ))}
              </div>
            ) : null}

            <div className="mx-auto w-full max-w-3xl px-4 pb-2">
              <div className="rounded-[26px] bg-surface-2 px-3 pt-3 pb-2 shadow-[var(--lg-shadow)] ring-1 ring-border">
                <div hidden={!keyOpen} className="pb-2">
                  <input type="password" ref={keyInput} aria-label="TopRouter API key" autoComplete="off"
                    onChange={e=>setKeyPresent(!!e.target.value.trim())}
                    className="w-full rounded-lg bg-surface p-2 text-sm text-text-main ring-1 ring-border focus:outline-none focus:ring-2 focus:ring-brand-500/25"
                    placeholder="TopRouter API key" />
                  <p className="mt-1 text-xs text-text-muted">Used only on this page. Clear the field to remove it.</p>
                </div>
                <textarea
                  disabled={!isHydrated}
                  value={draft}
                  onChange={(event) => setDraft(event.target.value)}
                  onKeyDown={handleKeyDown}
                  placeholder="Message AI"
                  rows={1}
                  className="w-full resize-none bg-transparent px-2 text-[15px] leading-6 text-text-main outline-none placeholder:text-text-muted custom-scrollbar max-h-[25vh] overflow-y-auto"
                />

                <div className="mt-2 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <button type="button" aria-expanded={keyOpen} aria-label="API key" onClick={()=>setKeyOpen(v=>!v)}
                      className="rounded-lg px-2 py-1 text-xs text-text-muted hover:bg-surface-3 hover:text-text-main">{keyPresent ? "Key set" : "API key"}</button>
                    <button type="button" aria-label="Attach files" onClick={() => fileInputRef.current?.click()} disabled={!activeModel || loadingData} className="p-2 text-text-muted hover:text-text-main transition rounded-full hover:bg-surface-2">
                      <span className="material-symbols-outlined text-[20px]">attach_file</span>
                    </button>
                    <input ref={fileInputRef} type="file" accept="image/*" multiple className="hidden" onChange={handleAttachFiles} />
                    <span className="text-xs font-medium text-text-muted truncate max-w-[120px]">{activeModel ? activeModel.name : "No model"}</span>
                  </div>

                  <div className="flex items-center gap-2">
                    {isSending ? (
                      <button type="button" aria-label="Stop generating" onClick={handleStop} className="p-2 text-text-main bg-surface-2 hover:bg-surface-3 transition rounded-full h-8 w-8 flex items-center justify-center">
                        <span className="material-symbols-outlined text-[16px]">stop</span>
                      </button>
                    ) : null}
                    <button type="button" aria-label="Send message" onClick={sendMessage} disabled={!canSend} className={`h-8 w-8 rounded-full flex items-center justify-center transition ${canSend ? 'bg-primary text-white hover:bg-primary/90' : 'bg-surface-2 text-text-muted cursor-not-allowed'}`}>
                      <span className="material-symbols-outlined text-[16px]">arrow_upward</span>
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>

          <p className="mx-auto mt-2 max-w-3xl px-4 pb-4 text-center text-[11px] text-text-muted">
            Model list is filtered from connected providers.
          </p>
        </div>
      </div>
    </div>
  );
}
