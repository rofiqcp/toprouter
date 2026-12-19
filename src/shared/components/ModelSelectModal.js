"use client";

import { useDeferredValue, useState, useMemo, useEffect } from "react";
import { readDashboard } from "@/shared/utils/dashboardReads";
import PropTypes from "prop-types";
import Modal from "./Modal";
import ProviderIcon from "./ProviderIcon";
import CapacityBadges from "./CapacityBadges";
import { useModelCaps } from "@/shared/hooks/useModelCaps";
import { parseSearchQuery, matchesSearch } from "@/shared/utils/modelSearchFilter";
import { AI_PROVIDERS } from "@/shared/constants/providers";
import { buildModelGroups, LIVE_CATALOG_PROVIDERS } from "@/shared/utils/selectableModels.js";

// Fetch each active account independently; one failed catalog must not hide
// the other accounts' successful results. Static catalog is the fallback.
const VIRTUAL_LIVE_CATALOGS = [["opencode", "opencode"]];

function useLiveProviderModels(isOpen, connections) {
  const [models, setModels] = useState({});
  const catalogKey = JSON.stringify(connections.filter(c => c?.id && LIVE_CATALOG_PROVIDERS.includes(c.provider))
    .map(c => [c.provider,c.id]).sort((a,b) => JSON.stringify(a).localeCompare(JSON.stringify(b))));
  useEffect(() => {
    queueMicrotask(() => setModels({}));
    if (!isOpen) return;
    const controller = new AbortController();
    // No-auth providers have no connection row, so their live catalog is queried
    // by provider id (OpenCode Free: the static registry only holds retired models).
    const queue = [...JSON.parse(catalogKey), ...VIRTUAL_LIVE_CATALOGS];
    const total = queue.length;
    const rows = [];
    async function worker() {
      while (queue.length && !controller.signal.aborted) {
        const [provider,id] = queue.shift();
        try {
          const data = await readDashboard("/api/providers/"+encodeURIComponent(id)+"/models",60000,8500);
          rows.push([provider, Array.isArray(data.models) ? data.models : []]);
          schedule();
        } catch { /* Keep static models when a live account is unavailable. */ }
      }
    }
    let timer;
    function schedule() {
      if (!timer && !controller.signal.aborted) timer = setTimeout(publish, 120);
    }
    function publish() {
      timer = null;
      if (controller.signal.aborted) return;
      const groups = {};
      for (const [provider,list] of rows) {
        const merged = groups[provider] ||= [];
        const seen = new Set(merged.map(m => m.id));
        for (const model of list) {
          if (!model?.id || seen.has(model.id)) continue;
          seen.add(model.id);
          merged.push({...model,name:model.name || model.display_name || model.id});
        }
      }
      setModels(groups);
    }
    for (let i=0; i<Math.min(3,total); i++) worker();
    return () => {controller.abort();clearTimeout(timer);};
  }, [isOpen,catalogKey]);
  return models;
}

export default function ModelSelectModal({
  isOpen,
  onClose,
  onSelect,
  onDeselect,
  selectedModel,
  activeProviders = [],
  connectionsLoaded = false,
  title = "Select Model",
  modelAliases = {},
  kindFilter = null,
  capFilter = null,
  addedModelValues = [],
  closeOnSelect = true,
}) {
  const [allConnections, setAllConnections] = useState(null);
  useEffect(() => {
    queueMicrotask(() => setAllConnections(null));
    if (!isOpen) return;
    const controller = new AbortController();
    if (connectionsLoaded) return;
    readDashboard("/api/providers").then(data => {
      if (!controller.signal.aborted && Array.isArray(data.connections)) setAllConnections(data.connections);
    }).catch(() => {});
    return () => controller.abort();
  }, [isOpen, connectionsLoaded]);
  const effectiveConnections = allConnections ?? activeProviders;
  // Filter activeProviders by serviceKinds when kindFilter set (e.g. "webSearch", "webFetch")
  const filteredActiveProviders = useMemo(() => {
    const activeOnly = effectiveConnections.filter(p => p && p.isActive !== false);
    if (!kindFilter) return activeOnly;
    return activeOnly.filter((p) => {
      const info = AI_PROVIDERS[p.provider];
      const kinds = info?.serviceKinds || ["llm"];
      return kinds.includes(kindFilter);
    });
  }, [effectiveConnections, kindFilter]);
  const { getCaps } = useModelCaps();
  const [searchQuery, setSearchQuery] = useState("");
  const deferredQuery = useDeferredValue(searchQuery);
  const [combos, setCombos] = useState([]);
  const [providerNodes, setProviderNodes] = useState([]);
  const [customModels, setCustomModels] = useState([]);
  const [disabledModels, setDisabledModels] = useState({});
  const liveModelsByProvider = useLiveProviderModels(isOpen, filteredActiveProviders);

  useEffect(() => {
    if (!isOpen) return;
    let alive = true;
    const load = (url, key, update, fallback) => {
      readDashboard(url, 10000).then(data => {
        if (alive) update(data[key] || fallback);
      }).catch(() => { if (alive) update(fallback); });
    };
    if (!kindFilter && !capFilter) load("/api/combos", "combos", setCombos, []);
    load("/api/provider-nodes", "nodes", setProviderNodes, []);
    load("/api/models/custom", "models", setCustomModels, []);
    load("/api/models/disabled", "disabled", setDisabledModels, {});
    return () => { alive = false; };
  }, [isOpen, kindFilter, capFilter]);

  const groupedModels = useMemo(() => buildModelGroups({
    connections: filteredActiveProviders,
    allConnections: effectiveConnections,
    kindFilter, modelAliases, providerNodes, customModels, disabledModels,
    liveModels: liveModelsByProvider,
  }), [filteredActiveProviders,effectiveConnections,kindFilter,modelAliases,providerNodes,customModels,disabledModels,liveModelsByProvider]);

  // Filter combos by search query (and hide combos when kindFilter is set — combos are LLM-only by design)
  const filteredCombos = useMemo(() => {
    if (kindFilter || capFilter) return [];
    const query = parseSearchQuery(deferredQuery);
    return combos.filter(c => matchesSearch([c.name, ...(c.models || []).filter(m => typeof m === "string")], query));
  }, [combos, deferredQuery, kindFilter, capFilter]);

  const filteredGroups = useMemo(() => {
  // Sort models alphabetically, with added models floated to top
  const sortModels = (models) => {
    const added = models.filter(m => addedModelValues.includes(m.value)).sort((a, b) => a.name.localeCompare(b.name));
    const rest = models.filter(m => !addedModelValues.includes(m.value)).sort((a, b) => a.name.localeCompare(b.name));
    return [...added, ...rest];
  };

  // Filter models by search query
    const query = parseSearchQuery(deferredQuery);

    const filtered = {};
    Object.entries(groupedModels).forEach(([providerId, group]) => {
      let models = group.models;
      // Filter by input-modality capability (vision/pdf/audioInput/videoInput).
      if (capFilter) {
        models = models.filter((m) => (getCaps(m.value)?.[capFilter] ?? m.caps?.[capFilter]) === true);
        if (models.length === 0) return;
      }
      if (!query.isEmpty) {
        models = models.filter(m => matchesSearch([m.name, m.id, m.value, group.name, providerId], query));
        if (!models.length) return;
      }
      filtered[providerId] = {
        ...group,
        models: sortModels(models),
      };
    });

    return filtered;
  }, [groupedModels, deferredQuery, addedModelValues, capFilter, getCaps]);

  const handleSelect = (model) => {
    const value = model?.value || model?.name || model;
    const isAdded = addedModelValues.includes(value);

    if (isAdded && onDeselect) {
      onDeselect(model);
    } else {
      onSelect(model);
    }

    if (closeOnSelect) {
      onClose();
      setSearchQuery("");
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={() => {
        onClose();
        setSearchQuery("");
      }}
      title={title}
      size="md"
      className="p-4!"
      footer={null}
    >
      {/* Info bar */}
      <div className="flex items-center gap-2 mb-3 px-2.5 py-2 bg-brand-500/8 border border-brand-500/20 rounded-lg text-xs text-text-muted">
        <span className="material-symbols-outlined text-primary shrink-0" style={{ fontSize: "14px" }}>info</span>
        <span>Click to add, click again to remove. Changes are saved automatically.</span>
      </div>

      {/* Search - compact */}
      <div className="mb-3">
        <div className="relative">
          <span className="material-symbols-outlined absolute left-2.5 top-1/2 -translate-y-1/2 text-text-muted text-[16px]">
            search
          </span>
          <input
            type="text"
            placeholder="Search models, !exclude, /regex/"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full pl-8 pr-3 py-1.5 bg-surface border border-border rounded text-xs focus:outline-none focus:ring-1 focus:ring-primary/50"
          />
        </div>
      </div>

      {/* Models grouped by provider - compact */}
      <div className="max-h-[400px] overflow-y-auto space-y-3">
        {/* Combos section - always first */}
        {filteredCombos.length > 0 && (
          <div>
            <div className="flex items-center gap-1.5 mb-1.5 sticky top-0 bg-surface py-0.5">
              <span className="material-symbols-outlined text-primary text-[14px]">layers</span>
              <span className="text-xs font-medium text-primary">Combos</span>
              <span className="text-[10px] text-text-muted">({filteredCombos.length})</span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {filteredCombos.map((combo) => {
                const isSelected = selectedModel === combo.name;
                return (
                  <button
                    key={combo.id}
                    onClick={() => handleSelect({ id: combo.name, name: combo.name, value: combo.name })}
                    className={`
                      px-2 py-1 rounded-xl text-xs font-medium transition-all border hover:cursor-pointer flex items-center gap-1
                      ${isSelected
                        ? "bg-brand-500/10 text-primary border-brand-500/40"
                        : addedModelValues.includes(combo.name)
                          ? "bg-brand-500/10 border-brand-500/40 text-primary hover:bg-brand-500/15"
                          : "bg-surface border-border text-text-main hover:border-brand-500/50 hover:bg-brand-500/5"
                      }
                    `}
                  >
                    {addedModelValues.includes(combo.name) && (
                      <span className="material-symbols-outlined leading-none" style={{ fontSize: "10px" }}>check</span>
                    )}
                    {combo.name}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Provider models */}
        {Object.entries(filteredGroups).map(([providerId, group]) => (
          <div key={providerId} className="model-group">
            {/* Provider header */}
            <div className="flex items-center gap-1.5 mb-1.5 sticky top-0 bg-surface py-0.5">
              <ProviderIcon
                src={`/providers/${providerId}.png`}
                alt={group.name}
                size={14}
                fallbackText={(group.name || providerId).slice(0, 2).toUpperCase()}
                fallbackColor={group.color}
              />
              <span className="text-xs font-medium text-primary">
                {group.name}
              </span>
              <span className="text-[10px] text-text-muted">
                ({group.models.length})
              </span>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {group.models.map((model) => {
                const isSelected = selectedModel === model.value;
                const isPlaceholder = model.isPlaceholder;
                return (
                  <button
                    key={model.value}
                    onClick={() => handleSelect(model)}
                    title={isPlaceholder ? "Select to pre-fill, then edit model ID in the input" : undefined}
                    className={`
                      px-2 py-1 rounded-xl text-xs font-medium transition-all border hover:cursor-pointer
                      ${isPlaceholder
                        ? "border-dashed border-border text-text-muted hover:border-brand-500/50 hover:text-primary bg-surface italic"
                        : isSelected
                          ? "bg-brand-500/10 text-primary border-brand-500/40"
                          : addedModelValues.includes(model.value)
                            ? "bg-brand-500/10 border-brand-500/40 text-primary hover:bg-brand-500/15"
                            : "bg-surface border-border text-text-main hover:border-brand-500/50 hover:bg-brand-500/5"
                      }
                    `}
                  >
                    <span className="flex items-center gap-1">
                      {addedModelValues.includes(model.value) && !isPlaceholder && (
                        <span className="material-symbols-outlined leading-none" style={{ fontSize: "10px" }}>check</span>
                      )}
                      {isPlaceholder ? (
                        <>
                          <span className="material-symbols-outlined text-[11px]">edit</span>
                          {model.name}
                        </>
                      ) : model.isCustom ? (
                        <>
                          {model.name}
                          <span className="text-[9px] opacity-60 font-normal">custom</span>
                          <CapacityBadges caps={getCaps(model.value)} />
                        </>
                      ) : (
                        <>
                          {model.name}
                          <CapacityBadges caps={getCaps(model.value)} />
                        </>
                      )}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        ))}

        {Object.keys(filteredGroups).length === 0 && filteredCombos.length === 0 && (
          <div className="text-center py-4 text-text-muted">
            <span className="material-symbols-outlined text-2xl mb-1 block">
              search_off
            </span>
            <p className="text-xs">No models found</p>
          </div>
        )}
      </div>
    </Modal>
  );
}

ModelSelectModal.propTypes = {
  isOpen: PropTypes.bool.isRequired,
  onClose: PropTypes.func.isRequired,
  onSelect: PropTypes.func.isRequired,
  onDeselect: PropTypes.func,
  selectedModel: PropTypes.string,
  activeProviders: PropTypes.arrayOf(
    PropTypes.shape({
      provider: PropTypes.string.isRequired,
    })
  ),
  title: PropTypes.string,
  modelAliases: PropTypes.object,
  kindFilter: PropTypes.string,
  addedModelValues: PropTypes.arrayOf(PropTypes.string),
  closeOnSelect: PropTypes.bool,
};
