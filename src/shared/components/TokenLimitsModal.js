"use client";

import { useState } from "react";
import Modal from "./Modal";
import Button from "./Button";

const CONTEXT_PRESETS = [32000, 64000, 128000, 200000, 256000, 512000, 1000000, 1048576, 2000000];
const OUTPUT_PRESETS = [4096, 8192, 16000, 16384, 32000, 32768, 64000, 65536, 128000, 131072, 262144, 384000, 524288];
const format = n => Number.isFinite(n) ? n.toLocaleString("en-US") : "Unknown";

export function TokenLimitsFields({ value, onChange, effective, saved, combo = false }) {
  return (
    <div className="space-y-2 rounded-lg border border-border p-3">
      <div className="text-sm font-medium">Token limits</div>
      <p className="text-xs text-text-muted">{combo ? "Auto follows the smallest member, including nested combos. A manual ceiling is a requested upper limit; the effective limit may be lower." : "Auto uses provider metadata or the model catalog. Override only with a verified model limit."}</p>
      {[["contextWindow", "Context window"], ["maxOutput", "Max output tokens"]].map(([key, label]) => {
        const presets = key === "contextWindow" ? CONTEXT_PRESETS : OUTPUT_PRESETS;
        const requested = saved?.[key];
        const actual = effective?.[key];
        return <div key={key}>
          <label className="mb-1 block text-xs font-medium">{label}</label>
          <div className="flex gap-2">
            <input aria-label={label} type="number" min="1" max="100000000" step="1"
              value={value?.[key] ?? ""} placeholder="Auto"
              onChange={e => onChange({ ...value, [key]: e.target.value === "" ? null : Number(e.target.value) })}
              className="min-w-0 flex-1 rounded-md border border-border bg-background px-2 py-1.5 text-sm" />
            <select aria-label={label + " preset"} value={presets.includes(value?.[key]) ? value[key] : value?.[key] ? "custom" : ""}
              onChange={e => { if (e.target.value !== "custom") onChange({ ...value, [key]: e.target.value ? Number(e.target.value) : null }); }}
              className="rounded-md border border-border bg-background px-2 py-1.5 text-xs">
              <option value="">Auto</option>
              <option value="custom" disabled>Custom</option>
              {presets.map(n => <option key={n} value={n}>{format(n)}</option>)}
            </select>
          </div>
          <div className="mt-1 text-xs text-text-muted">
            Selected: {value?.[key] != null ? "Manual " + format(value[key]) : "Auto"}
          </div>
          {actual != null && <div className="mt-0.5 text-xs text-text-muted">
            Saved: {requested != null ? "Manual " + format(requested) : "Auto"} · Effective: {format(actual)}
            {combo && requested != null && actual < requested && <span className="ml-1"> (limited by member capacity)</span>}
          </div>}
        </div>;
      })}
    </div>
  );
}

export default function TokenLimitsModal({ title, initial, effective, onSave, onClose }) {
  const [limits, setLimits] = useState(initial || {});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  return <Modal isOpen onClose={onClose} title={title || "Model token limits"}>
    <div className="flex flex-col gap-3">
      <TokenLimitsFields value={limits} onChange={setLimits} effective={effective} saved={initial} />
      {error && <p className="text-xs text-red-500">{error}</p>}
      <div className="flex gap-2">
        <Button variant="ghost" onClick={onClose} fullWidth>Cancel</Button>
        <Button fullWidth disabled={saving} onClick={async () => {
          setSaving(true); setError("");
          try { await onSave(limits); onClose(); }
          catch (err) { setError(err.message || "Failed to save token limits"); }
          finally { setSaving(false); }
        }}>{saving ? "Saving..." : "Save"}</Button>
      </div>
    </div>
  </Modal>;
}
