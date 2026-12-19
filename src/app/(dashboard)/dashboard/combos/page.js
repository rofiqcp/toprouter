"use client";

import { useState, useEffect, useCallback, useRef, memo } from "react";
import { Card, Button, Input, CardSkeleton, ConfirmModal, CapacityBadges, Select, Toggle } from "@/shared/components";
import { useCopyToClipboard } from "@/shared/hooks/useCopyToClipboard";
import { ComboFormModal, loadEditor, ModelSelectModal } from "./deferredDialog";
import { fetchDashboardSettings } from "@/shared/utils/fetchDashboardSettings";
import { readDashboard, invalidateCatalog } from "@/shared/utils/dashboardReads";
import { useModelCaps } from "@/shared/hooks/useModelCaps";
import { isOpenAICompatibleProvider, isAnthropicCompatibleProvider } from "@/shared/constants/providers";
import CooldownSettings from "./CooldownSettings";
import { getProviderModels } from "open-sse/config/providerModels.js";
import { getProvidersByKind } from "@/shared/constants/providers";
import { translate } from "@/i18n/runtime";

const EMPTY_STRATEGY = {};

// Capacity adapter: global fallback pools of models per input-modality capability.
// A request needing a capability the target model/combo lacks switches straight
// to the first enabled model here instead of erroring or dropping the data.
const CAPACITY_ADAPTER_CAPS = [
  { key: "vision", label: "Vision", icon: "visibility", desc: "Images" },
  // pdf, videoInput temporarily hidden — no translator support yet for those blocks.
  { key: "audioInput", label: "Audio", icon: "graphic_eq", desc: "Audio input" },
];
const DEFAULT_FALLBACK_MODEL = "oc/mimo-v2.5-free";
const EMPTY_CAP_ENTRY = { enabled: true, roundRobin: false, models: [] };
const EMPTY_CAPACITY_ADAPTER = {
  vision: { ...EMPTY_CAP_ENTRY },
  pdf: { ...EMPTY_CAP_ENTRY },
  audioInput: { ...EMPTY_CAP_ENTRY },
  videoInput: { ...EMPTY_CAP_ENTRY },
};
// Backward-compat: legacy stored form was an array of {model, enabled}.
function normalizeCapEntry(entry) {
  if (Array.isArray(entry)) {
    return { enabled: true, roundRobin: false, models: entry.map((e) => e?.model || e).filter(Boolean) };
  }
  if (entry && typeof entry === "object") {
    return {
      enabled: entry.enabled !== false,
      roundRobin: !!entry.roundRobin,
      models: Array.isArray(entry.models) ? entry.models.filter(Boolean) : [],
    };
  }
  return { ...EMPTY_CAP_ENTRY };
}

export default function CombosPage() {
  const [combos, setCombos] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [editingCombo, setEditingCombo] = useState(null);
  const [activeProviders, setActiveProviders] = useState([]);
  const [comboStrategies, setComboStrategies] = useState({});
  const [capacityAdapter, setCapacityAdapter] = useState(EMPTY_CAPACITY_ADAPTER);
  const { getCaps } = useModelCaps(900);
  const [confirmState, setConfirmState] = useState(null);
  const { copied, copy } = useCopyToClipboard();

  const [failure, setFailure] = useState("");
  const [ready, setReady] = useState(false);
  const [auxFailure, setAuxFailure] = useState(false);
  const [limitError, setLimitError] = useState(false);
  const [visible, setVisible] = useState(8);
  const revision = useRef(0);
  const timer = useRef();
  const refreshLimits = useCallback(() => {
    const version = ++revision.current;
    clearTimeout(timer.current);
    setLimitError(false);
    timer.current = setTimeout(async () => {
      try {
        const {combos: rows} = await readDashboard("/api/combos?limits=1", 60000, 25000);
        if (version !== revision.current) return;
        const byId = new Map(rows.map(row => [row.id, row]));
        setCombos(list => list.map(row => {
          const latest = byId.get(row.id);
          if (!latest || latest.name !== row.name || JSON.stringify(latest.models) !== JSON.stringify(row.models)
              || JSON.stringify(latest.tokenLimits) !== JSON.stringify(row.tokenLimits)) return row;
          return {...row, effectiveTokenLimits: latest.effectiveTokenLimits};
        }));
      } catch { if (version === revision.current) setLimitError(true); }
    }, 1500);
  }, []);

  const fetchData = useCallback(async () => {
    const version = ++revision.current;
    try {
      const data = await readDashboard("/api/combos", 10000);
      if (version !== revision.current) return;
      setCombos(data.combos.filter(c => !c.kind || c.kind === "llm"));
      setFailure("");
      refreshLimits();
    } catch {
      if (version === revision.current) setFailure("Could not load combos.");
    } finally { setLoading(false); }
  }, [refreshLimits]);

  useEffect(() => {
    let alive = true;
    const generation = revision;
    queueMicrotask(() => { if (alive) fetchData(); });
    return () => { alive = false; generation.current++; clearTimeout(timer.current); };
  }, [fetchData]);
  useEffect(() => {

    let alive = true;
    fetchDashboardSettings().then(data => {
      if (!alive) return;
      setComboStrategies(data.comboStrategies || {});
      const adapter = {...data.capacityAdapter};
      for (const cap of CAPACITY_ADAPTER_CAPS) adapter[cap.key] = normalizeCapEntry(adapter[cap.key]);
      setCapacityAdapter(adapter);
      setReady(true);
    }).catch(() => { if (alive) setAuxFailure(true); });
    readDashboard("/api/providers").then(data => {
      if (alive) setActiveProviders(data.connections || []);
    }).catch(() => { if (alive) setAuxFailure(true); });
    return () => { alive = false; };
  }, []);
  useEffect(() => {
    if (visible >= combos.length) return;
    const id = requestAnimationFrame(() => setVisible(n => n + 12));
    return () => cancelAnimationFrame(id);
  }, [visible, combos.length]);

  useEffect(() => {
    if (loading || failure || navigator.connection?.saveData) return;
    const warm = () => { if (!document.hidden) loadEditor().catch(() => {}); };
    if (window.requestIdleCallback) {
      const id = window.requestIdleCallback(warm, {timeout: 800});
      return () => window.cancelIdleCallback(id);
    }
    const id = setTimeout(warm, 250);
    return () => clearTimeout(id);
  }, [loading, failure]);

  function applySaved(row) {
    invalidateCatalog();
    setCombos(list => list.some(c => c.id === row.id)
      ? list.map(c => c.id === row.id ? row : c) : [...list, row]);
    refreshLimits();
  }

  const handleSetCapacityAdapter = async (next) => {
    const previous = capacityAdapter;
    setCapacityAdapter(next);
    try {
      const response = await fetch("/api/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ capacityAdapter: next }),
      });
      if (!response.ok) throw Error("Settings update failed");
    } catch (error) {
      setCapacityAdapter(previous);
      alert("Unable to save capacity adapter");
      console.log("Error updating capacity adapter:", error);
    }
  };

  const handleCreate = async (data) => {
    try {
      const res = await fetch("/api/combos", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
      });
      if (res.ok) {
        applySaved(await res.json());
        setShowCreateModal(false);
      } else {
        const err = await res.json();
        alert(err.error || translate("Failed to create combo"));
      }
    } catch (error) {
      alert("Could not confirm creation. Check your connection and refresh before retrying.");
    }
  };

  const handleUpdate = async (id, data) => {
    try {
      const res = await fetch(`/api/combos/${id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
      });
      if (res.ok) {
        applySaved(await res.json());
        setEditingCombo(null);
      } else {
        const err = await res.json();
        alert(err.error || translate("Failed to update combo"));
      }
    } catch (error) {
      alert("Could not confirm changes. Your draft is still open.");
    }
  };

  const handleDelete = useCallback(async (id) => {
    setConfirmState({
      title: "Delete Combo",
      message: translate("Delete this combo?"),
      onConfirm: async () => {
        setConfirmState(null);
        try {
          const res = await fetch(`/api/combos/${id}`, { method: "DELETE" });
          if (res.ok) {
            invalidateCatalog();
            setCombos(list => list.filter(c => c.id !== id));
            refreshLimits();
          } else throw Error();
        } catch {
          alert("Could not delete the combo. Refresh and try again.");
        }
      }
    });
  }, [refreshLimits]);

  // Merge a per-combo strategy patch into settings.comboStrategies. Passing an empty
  // patch (strategy back to default "fallback") drops the entry entirely.
  const handleSetComboStrategy = useCallback(async (comboName, patch) => {
    try {
      const updated = { ...comboStrategies };
      const next = { ...(updated[comboName] || {}), ...patch };
      // Prune to keep settings clean: default fallback with no extras = no entry.
      if ((!next.fallbackStrategy || next.fallbackStrategy === "fallback") && Object.keys(next).every(k=>k==="fallbackStrategy")) {
        delete updated[comboName];
      } else {
        updated[comboName] = next;
      }

      const response = await fetch("/api/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ comboStrategies: updated }),
      });

      if (!response.ok) throw new Error("Settings update failed");
      setComboStrategies(updated);
      return true;
    } catch (error) {
      console.log("Error updating combo strategy:", error);
      return false;
    }
  }, [comboStrategies]);

  if (failure) return <p role="alert">{failure} <button onClick={fetchData}>Retry</button></p>;
  if (loading) {
    return (
      <div className="flex flex-col gap-6">
        <CardSkeleton />
        <CardSkeleton />
      </div>
    );
  }

  return (
    <div className="flex min-w-0 flex-col gap-6 px-1 sm:px-0">
      {auxFailure && <p role="alert">Some settings or providers are unavailable. <button onClick={() => location.reload()}>Reload</button></p>}
      {limitError && <p role="alert">Limits unavailable. <button onClick={refreshLimits}>Retry limits</button></p>}
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <p className="text-sm text-text-muted">
            Group models under one name, then pick a strategy per combo.
          </p>
          <details className="relative mt-2">
            <summary className="inline-flex cursor-pointer list-none items-center gap-1 rounded-full px-2 py-1 text-xs text-text-muted transition-colors hover:bg-surface-2 hover:text-text-main marker:content-none">
              <span className="material-symbols-outlined text-[14px]">info</span>
              Strategy guide
            </summary>
            <div className="absolute left-0 top-full z-50 mt-2 w-[min(22rem,calc(100vw-2rem))] rounded-[14px] border border-border bg-surface p-3 text-xs leading-relaxed shadow-[var(--lg-shadow)]">
              <dl className="flex flex-col gap-2 text-text-muted">
                <div><dt className="font-semibold text-text-main">Fallback</dt><dd>Tries models in order; next on failure.</dd></div>
                <div><dt className="font-semibold text-text-main">Round Robin</dt><dd>Rotates models across requests to spread load.</dd></div>
                <div><dt className="font-semibold text-text-main">Fusion</dt><dd>All models in parallel plus a judge that synthesizes one answer; best quality, highest cost (every request bills all panel models + the judge, N+1 calls).</dd></div>
              </dl>
            </div>
          </details>
        </div>
        <Button icon="add" onClick={() => setShowCreateModal(true)} onPointerEnter={loadEditor} className="w-full sm:w-auto whitespace-nowrap">
          Create Combo
        </Button>
      </div>

      <ComboPresets onCreated={() => { invalidateCatalog(); return fetchData(); }} />

      {/* Combos List */}
      {combos.length === 0 ? (
        <Card>
          <div className="text-center py-12">
            <div className="inline-flex items-center justify-center w-16 h-16 rounded-full bg-primary/10 text-primary mb-4">
              <span className="material-symbols-outlined text-[32px]">layers</span>
            </div>
            <p className="text-text-main font-medium mb-1">No combos yet</p>
            <p className="text-sm text-text-muted mb-4">Create model combos with fallback support</p>
            <Button icon="add" onClick={() => setShowCreateModal(true)} onPointerEnter={loadEditor} className="w-full sm:w-auto">
              Create Combo
            </Button>
          </div>
        </Card>
      ) : (
        <div className="flex flex-col gap-4">
          {combos.slice(0, visible).map((combo) => (
            <ComboCard
              key={combo.id}
              combo={combo}
              getCaps={getCaps}
              ready={ready}
              copied={copied === `combo-${combo.id}`}
              onCopy={copy}
              onEdit={setEditingCombo}
              onDelete={handleDelete}
              strategy={comboStrategies[combo.name] || EMPTY_STRATEGY}
              saveStrategy={handleSetComboStrategy}
            />
          ))}
        </div>
      )}

      {/* Shared automatic model cooldown, not tied to a single Combo. */}
      <CooldownSettings />

      {/* Capacity Adapter */}
      {ready && <CapacityAdapterSection
        capacityAdapter={capacityAdapter}
        onChange={handleSetCapacityAdapter}
        activeProviders={activeProviders}
        getCaps={getCaps}
      />}

      {/* Create Modal - Use key to force remount and reset state */}
      {showCreateModal && (
        <ComboFormModal
          key="create"
          isOpen={showCreateModal}
          onClose={() => setShowCreateModal(false)}
          onSave={handleCreate}
          activeProviders={activeProviders}
        />
      )}

      {editingCombo && (
        <ComboFormModal
          key={editingCombo.id}
          isOpen={!!editingCombo}
          combo={combos.find(c => c.id === editingCombo.id) || editingCombo}
          onClose={() => setEditingCombo(null)}
          onSave={(data) => handleUpdate(editingCombo.id, data)}
          activeProviders={activeProviders}
        />
      )}

      {/* Confirm Delete Modal */}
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

const STRATEGY_OPTIONS = [
  { value: "fallback", label: "Fallback — try in order" },
  { value: "round-robin", label: "Round Robin — rotate" },
  { value: "smart", label: "Smart — System One + fallback" },
  { value: "fusion", label: "Fusion — panel + judge" },
];

const ComboCard = memo(function ComboCard({ combo, getCaps, ready, copied, onCopy, onEdit, onDelete, strategy, saveStrategy }) {
  const onSetStrategy = patch => saveStrategy(combo.name, patch);
  const [opened, setOpened] = useState(false);
  const current = strategy.fallbackStrategy || "fallback";
  const judge = strategy.judgeModel || "";
  const isFusion = current === "fusion";

  return (
    <Card padding="sm" className="group combo-row">
      <div className="flex min-w-0 flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 flex-1 items-start gap-3 sm:items-center">
          <div className="size-8 rounded-lg bg-primary/10 flex items-center justify-center shrink-0">
            <span className="material-symbols-outlined text-primary text-[18px]">layers</span>
          </div>
          <div className="min-w-0 flex-1">
            <code className="block truncate font-mono text-sm font-medium">{combo.name}</code>
            {combo.effectiveTokenLimits && <div className="mt-1 text-[11px] text-text-muted">
              {[["contextWindow", "Context"], ["maxOutput", "Output"]].map(([key, label]) => {
                const effective = combo.effectiveTokenLimits[key];
                const requested = combo.tokenLimits?.[key];
                return <div key={key}>
                  {label}: {effective?.toLocaleString() || "Unknown"} effective · {requested != null ? "Manual " + requested.toLocaleString() : "Auto (minimum)"}
                  {requested != null && effective != null && effective < requested && " · limited by member capacity"}
                </div>;
              })}
            </div>}
            <div className="mt-1 flex min-w-0 flex-wrap items-center gap-1">
              {combo.models.length === 0 ? (
                <span className="text-xs text-text-muted italic">No models</span>
              ) : (
                combo.models.slice(0, 3).map((model, index) => (
                  <code key={index} className="inline-flex items-center gap-1 rounded bg-black/5 px-1.5 py-0.5 font-mono text-xs text-text-muted dark:bg-white/5">
                    <span>{model}</span>
                    <CapacityBadges caps={getCaps?.(model)} />
                  </code>
                ))
              )}
              {combo.models.length > 3 && (
                <span className="text-[10px] text-text-muted">+{combo.models.length - 3} {translate("more")}</span>
              )}
            </div>
            {/* Fusion: judge picker (Auto = first model) */}
            {isFusion && (
              <div className="mt-2 flex min-w-0 flex-wrap items-center gap-1.5">
                <span className="text-[11px] font-medium text-text-muted">Judge</span>
                <select aria-label="Fusion judge" value={combo.models.includes(judge) ? judge : ""}
                  onChange={e => onSetStrategy({judgeModel:e.target.value})}
                  className="max-w-full rounded border border-border bg-background px-2 py-1 font-mono text-xs">
                  <option value="">Auto — {combo.models[0] || "first model"}</option>
                  {combo.models.map(model => <option key={model} value={model}>{model}</option>)}
                </select>
                {judge && !combo.models.includes(judge) && <span className="text-xs text-red-500">Saved judge is no longer a member. Choose Auto or a current model.</span>}
                {judge && (
                  <button
                    onClick={() => onSetStrategy({ judgeModel: "" })}
                    className="p-0.5 rounded text-text-muted hover:text-red-500 hover:bg-red-500/10 transition-colors"
                    title="Reset judge to Auto"
                  >
                    <span className="material-symbols-outlined text-[13px]">close</span>
                  </button>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Actions */}
        <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:items-center sm:gap-3 sm:shrink-0">
          {/* Strategy selector — always visible */}
          <div className="w-full sm:w-[200px]">
            <Select
              disabled={!ready} options={ready ? STRATEGY_OPTIONS : [{value:current,label:"Loading…"}]}
              value={current}
              onChange={(e) => onSetStrategy({ fallbackStrategy: e.target.value })}
              selectClassName="py-1.5 text-xs"
            />
          </div>

          <div className="grid grid-cols-3 gap-1 sm:flex">
            <button
              onClick={(e) => { e.stopPropagation(); onCopy(combo.name, `combo-${combo.id}`); }}
              className="flex flex-col items-center rounded px-2 py-1 text-text-muted transition-colors hover:bg-black/5 hover:text-primary dark:hover:bg-white/5"
              title="Copy combo name"
            >
              <span className="material-symbols-outlined text-[18px]">
                {copied ? "check" : "content_copy"}
              </span>
              <span className="text-[10px] leading-tight">Copy</span>
            </button>
            <button
              onPointerEnter={loadEditor} onFocus={loadEditor} onClick={() => onEdit(combo)}
              className="flex flex-col items-center rounded px-2 py-1 text-text-muted transition-colors hover:bg-black/5 hover:text-primary dark:hover:bg-white/5"
              title="Edit"
            >
              <span className="material-symbols-outlined text-[18px]">edit</span>
              <span className="text-[10px] leading-tight">Edit</span>
            </button>
            <button
              onClick={() => onDelete(combo.id)}
              className="flex flex-col items-center rounded px-2 py-1 text-red-500 transition-colors hover:bg-red-500/10"
              title="Delete"
            >
              <span className="material-symbols-outlined text-[18px]">delete</span>
              <span className="text-[10px] leading-tight">Delete</span>
            </button>
          </div>
        </div>
      </div>

      {ready &&   <details onToggle={e => { if (e.currentTarget.open) setOpened(true); }} className="mt-3 border-t border-border-subtle pt-2">
    <summary className="cursor-pointer text-xs font-medium text-text-muted">Concurrency & queue</summary>
    {opened && <ConcurrencySettings key={combo.id} policy={strategy.concurrency} legacy={combo.name==="VIOLA-GENERATE"} onSave={concurrency=>onSetStrategy({concurrency})} />}
      </details>}
      {current === "smart" && <SmartRoutingSettings policy={strategy.smartRouting} onSave={smartRouting=>onSetStrategy({smartRouting})} />}
    </Card>
  );
});

function ConcurrencySettings({policy,legacy,onSave}) {
  const [enabled,setEnabled]=useState(legacy||policy?.enabled===true);
  const [active,setActive]=useState(String(policy?.maxActive??2));
  const [waiting,setWaiting]=useState(String(policy?.maxWaiting??20));
  const [seconds,setSeconds]=useState(String((policy?.timeoutMs??60000)/1000));
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState("");
  const valid=(v,min,max)=>/^\d+$/.test(v)&&Number(v)>=min&&Number(v)<=max;
  async function save(){
    if(!valid(active,1,64)||!valid(waiting,1,200)||!valid(seconds,1,600)){setMessage("Invalid limits: active 1–64, waiting 1–200, seconds 1–600.");return;}
    setBusy(true);setMessage("");
    try{
      if(!await onSave({enabled,maxActive:Number(active),maxWaiting:Number(waiting),timeoutMs:Number(seconds)*1000}))throw new Error("Save failed");
      setMessage("Saved");
    }catch{setMessage("Unable to save concurrency policy");}
    finally{setBusy(false);}
  }
  return (
    <div className="flex flex-col gap-3 pt-3">
      <Toggle checked={enabled} onChange={setEnabled} disabled={legacy} label="Limit active requests" description={legacy?"VIOLA always retains a concurrency limit.":"Limit this combo without affecting other combos."}/>
      {enabled&&<div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
        <Input label="Max active" inputMode="numeric" value={active} onChange={e=>setActive(e.target.value)}/>
        <Input label="Max waiting" inputMode="numeric" value={waiting} onChange={e=>setWaiting(e.target.value)}/>
        <Input label="Timeout (seconds)" inputMode="numeric" value={seconds} onChange={e=>setSeconds(e.target.value)}/>
      </div>}
      <div className="flex items-center gap-3"><Button size="sm" onClick={save} disabled={busy}>Save limits</Button><span role="status" className="text-xs text-text-muted">{message}</span></div>
    </div>
  );
}

function CapacityAdapterSection({ capacityAdapter, onChange, activeProviders, getCaps }) {
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <p className="text-sm font-medium">Vision Adapter</p>
          <p className="text-xs text-text-muted mt-0.5">
            Your model can&apos;t read image/audio? Auto-switches to a model in the pool below.
          </p>
          <ul className="mt-1.5 text-[11px] text-text-muted flex flex-col gap-0.5">
            <li><span className="font-medium text-text-main">Vision</span> — images (png, jpg, webp, …)</li>
            <li><span className="font-medium text-text-main">Audio</span> — audio input</li>
          </ul>
        </div>
      </div>
      <div className="flex flex-col gap-4">
        {CAPACITY_ADAPTER_CAPS.map((cap) => (
          <CapacityAdapterCap
            key={cap.key}
            cap={cap}
            entry={capacityAdapter[cap.key] || EMPTY_CAP_ENTRY}
            onChange={(entry) => onChange({ ...capacityAdapter, [cap.key]: entry })}
            activeProviders={activeProviders}
            getCaps={getCaps}
          />
        ))}
      </div>
    </div>
  );
}

function CapacityAdapterCap({ cap, entry, onChange, activeProviders, getCaps }) {
  const [showModelSelect, setShowModelSelect] = useState(false);
  const { enabled, roundRobin, models } = entry;

  const patch = (p) => onChange({ ...entry, ...p });

  const handleAdd = (model) => {
    if (models.includes(model.value)) return;
    patch({ models: [...models, model.value] });
  };

  const handleRemove = (index) => {
    const next = models.filter((_, i) => i !== index);
    patch({ models: next.length === 0 ? [DEFAULT_FALLBACK_MODEL] : next });
  };

  const handleMove = (index, delta) => {
    const target = index + delta;
    if (target < 0 || target >= models.length) return;
    const next = [...models];
    [next[index], next[target]] = [next[target], next[index]];
    patch({ models: next });
  };

  return (
    <Card padding="sm" className={`group ${!enabled ? "opacity-50" : ""}`}>
      <div className="flex min-w-0 flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        {/* Master toggle + icon + label + chips */}
        <div className="flex min-w-0 flex-1 items-start gap-2.5 sm:items-center">
          <Toggle
            checked={enabled}
            onChange={(v) => patch({ enabled: v })}
            aria-label={`${translate("Enable")} ${cap.label} ${translate("adapter")}`}
          />
          <div className="size-8 rounded-lg bg-primary/10 flex items-center justify-center shrink-0">
            <span className="material-symbols-outlined text-primary text-[18px]">{cap.icon}</span>
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <code className="font-mono text-sm font-medium">{cap.label}</code>
              <span className="text-[10px] text-text-muted">— {cap.desc}</span>
            </div>
            <div className="mt-1 flex min-w-0 flex-wrap items-center gap-1">
              {models.length === 0 ? (
                <span className="text-xs text-text-muted italic">No models</span>
              ) : (
                models.slice(0, 3).map((model, index) => (
                  <code
                    key={`${model}-${index}`}
                    className="group/chip inline-flex items-center gap-1 rounded bg-black/5 px-1.5 py-0.5 font-mono text-xs text-text-muted dark:bg-white/5"
                  >
                    <span>{model}</span>
                    <CapacityBadges caps={getCaps?.(model)} />
                    <button onClick={() => handleMove(index, -1)} disabled={index === 0} className={`leading-none opacity-0 group-hover/chip:opacity-100 ${index === 0 ? "text-text-muted/20" : "text-text-muted hover:text-primary"}`}>
                      <span className="material-symbols-outlined text-[12px]">arrow_upward</span>
                    </button>
                    <button onClick={() => handleMove(index, 1)} disabled={index === models.length - 1} className={`leading-none opacity-0 group-hover/chip:opacity-100 ${index === models.length - 1 ? "text-text-muted/20" : "text-text-muted hover:text-primary"}`}>
                      <span className="material-symbols-outlined text-[12px]">arrow_downward</span>
                    </button>
                    <button onClick={() => handleRemove(index)} className="leading-none opacity-0 group-hover/chip:opacity-100 text-text-muted hover:text-red-500">
                      <span className="material-symbols-outlined text-[12px]">close</span>
                    </button>
                  </code>
                ))
              )}
              {models.length > 3 && (
                <span className="text-[10px] text-text-muted">+{models.length - 3} more</span>
              )}
            </div>
          </div>
        </div>

        {/* Actions: Round-robin toggle + Add Model */}
        <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:items-center sm:gap-3 sm:shrink-0">
          <label className="flex items-center gap-1.5 text-xs text-text-muted cursor-pointer select-none">
            <Toggle
              checked={roundRobin}
              onChange={(v) => patch({ roundRobin: v })}
              disabled={!enabled}
              aria-label={`Round-robin ${cap.label} adapter`}
            />
            <span>Round</span>
          </label>
          <Button
            icon="add"
            variant="ghost"
            size="sm"
            onClick={() => setShowModelSelect(true)}
            disabled={!enabled}
            title={`${translate("Add")} ${cap.label} ${translate("model")}`}
          >
            Add Model
          </Button>
        </div>
      </div>

      {showModelSelect && (
        <ModelSelectModal connectionsLoaded={activeProviders.length > 0}
          isOpen={showModelSelect}
          onClose={() => setShowModelSelect(false)}
          onSelect={handleAdd}
          activeProviders={activeProviders}
          title={`Add ${cap.label} Model`}
          addedModelValues={models}
          capFilter={cap.key}
          closeOnSelect={false}
        />
      )}
    </Card>
  );
}

function ComboPresets({onCreated}) {
  const [source,setSource]=useState("cursor");
  const [preview,setPreview]=useState(null);
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState("");
  async function load() {
    setBusy(true);setMessage("");setPreview(null);
    try {
      const res=await fetch("/api/combos/presets?source="+encodeURIComponent(source));
      const data=await res.json();
      if(!res.ok)throw Error(data.error);
      setPreview(data);
    } catch(e){setMessage(e.message||"Preview failed");}finally{setBusy(false);}
  }
  async function create() {
    if(!preview||preview.source!==source)return;
    setBusy(true);setMessage("");
    try {
      const res=await fetch("/api/combos/presets",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({source,names:preview.items.filter(i=>!i.exists).map(i=>i.name)})});
      const data=await res.json();if(!res.ok)throw Error(data.error);
      setMessage("Created "+data.createdCount+" · Skipped "+data.skippedCount);setPreview(null);await onCreated();
    }catch(e){setMessage(e.message||"Creation failed");}finally{setBusy(false);}
  }
  return <Card><div className="flex flex-col gap-3">
    <div className="font-medium">Client model presets</div>
    <div className="text-sm text-text-muted">Create missing model aliases from the local catalog. Existing combos are preserved.</div>
    <div className="flex flex-wrap items-center gap-2">
      <select className="rounded border border-border bg-background p-2" value={source} disabled={busy} onChange={e=>{setSource(e.target.value);setPreview(null);setMessage("");}}>
        <option value="cursor">Cursor</option><option value="claude">Claude Code</option>
      </select>
      <Button disabled={busy} onClick={load}>Preview presets</Button>
      {preview&&<Button disabled={busy||!preview.toCreate} onClick={create}>Create {preview.toCreate} missing combos</Button>}
    </div>
    {preview&&<div className="max-h-64 overflow-y-auto text-sm">{preview.items.map(i=><div className="flex flex-wrap justify-between gap-2 border-b border-border py-1" key={i.name}><span>{i.name}</span><span className="text-text-muted">{i.exists?"Existing":i.models.join(", ")}</span></div>)}</div>}
    {message&&<p role="status" className="text-sm">{message}</p>}
  </div></Card>;
}


function SmartRoutingSettings({policy,onSave}) {
  const [routerModel,setModel]=useState(policy?.routerModel||"");
  const [allowExternal,setExternal]=useState(policy?.allowExternal===true);
  const [sessionSticky,setSessionSticky]=useState(policy?.sessionSticky!==false);
  const [smartPolicy,setSmartPolicy]=useState(policy?.smartPolicy || "strict");
  const [confidence,setConfidence]=useState(policy?.confidenceThreshold ?? 0.8);
  const models=getProvidersByKind("systemone").flatMap(p=>getProviderModels(p.id).filter(m=>m.kind==="systemone"&&m.payloadShape!=="fields").map(m=>({id:p.id+"/"+m.id,name:p.name+" / "+m.name})));
  const external=routerModel&&!routerModel.startsWith("ollama-local/");
  return <div className="mt-3 space-y-2 border-t border-border pt-3">
    <p className="text-sm font-medium">System One classifier</p>
    <p className="text-xs text-text-muted">Classifies the latest user text (up to 2,000 characters). Only configured combo members can be selected; capability checks and fallback remain active.</p>
    <select className="w-full rounded border border-border bg-background p-2 text-sm" value={routerModel} onChange={e=>{setModel(e.target.value);setExternal(false);}}>
      <option value="">Disabled — fallback only</option>
      {models.map(m=><option key={m.id} value={m.id}>{m.name}</option>)}
    </select>
    {external&&<label className="flex gap-2 text-xs"><input type="checkbox" checked={allowExternal} onChange={e=>setExternal(e.target.checked)}/> Allow sending the latest user text to this additional external provider.</label>}
    <label className="flex gap-2 text-xs"><input type="checkbox" checked={sessionSticky} onChange={e=>setSessionSticky(e.target.checked)}/> Keep model selection within authenticated client sessions</label>
    {sessionSticky && <select aria-label="Smart routing session policy" className="w-full rounded border border-border bg-background p-2 text-sm" value={smartPolicy} onChange={e=>setSmartPolicy(e.target.value)}>
      <option value="strict">Strict — retain selected model</option>
      <option value="smart-switch">Adaptive — switch at high confidence</option>
      <option value="custom">Custom confidence threshold</option>
    </select>}
    {sessionSticky && smartPolicy==="custom" && <label className="flex gap-2 items-center text-xs">Confidence <input type="number" min="0" max="1" step="0.05" value={confidence} onChange={e=>setConfidence(Number(e.target.value))} className="rounded border border-border bg-background p-1"/></label>}
    <Button disabled={!!external&&!allowExternal} onClick={()=>onSave({enabled:!!routerModel,routerModel,allowExternal:!!external&&allowExternal,sessionSticky,smartPolicy,...(smartPolicy==="custom" ? {confidenceThreshold:Math.max(0,Math.min(1,confidence))} : {})})}>Save classifier</Button>
    <p className="text-xs text-text-muted">Saved: {policy?.enabled?policy.routerModel:"Disabled"}</p>
  </div>;
}
