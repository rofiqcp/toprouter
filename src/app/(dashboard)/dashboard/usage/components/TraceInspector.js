"use client";

import { useEffect, useMemo, useState } from "react";
import { cn } from "@/shared/utils/cn";

function flatten(value, prefix = "", out = {}, depth = 0) {
  if (depth > 12 || Object.keys(out).length > 2000) return out;
  if (value === null || typeof value !== "object") {
    out[prefix || "$"] = JSON.stringify(value);
    return out;
  }
  const items = Object.entries(value);
  if (!items.length) out[prefix || "$"] = Array.isArray(value) ? "[]" : "{}";
  for (const [k, v] of items.slice(0, 300)) flatten(v, prefix ? prefix + "." + k : k, out, depth + 1);
  return out;
}

function compareStages(a, b) {
  if (a == null || b == null) return null;
  const before = flatten(a), after = flatten(b);
  const changes = [];
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (before[key] !== after[key]) changes.push({
      path: key,
      kind: !(key in before) ? "added" : !(key in after) ? "removed" : "changed",
      before: before[key], after: after[key],
    });
  }
  return changes;
}

function formatJSON(payload) {
  if (payload === undefined) return "Not captured";
  return JSON.stringify(payload, null, 2) ?? "Not captured";
}

function asReadableText(value) {
  if (typeof value === "string") return value.slice(0, 6000);
  if (Array.isArray(value)) return value.map(v => asReadableText(v)).filter(Boolean).join("\\n").slice(0, 6000);
  if (!value || typeof value !== "object") return "";
  if (typeof value.text === "string") return value.text.slice(0, 6000);
  if (typeof value.content === "string") return value.content.slice(0, 6000);
  if (value.content) return asReadableText(value.content);
  if (value.parts) return asReadableText(value.parts);
  if (value.output) return asReadableText(value.output);
  return "";
}

function ConversationPreview({ trace }) {
  const stage = trace.stages.find(s => s.key === "client")?.data;
  const request = stage?.body || trace.stages.find(s => s.key === "normalized")?.data || {};
  const sourceMessages = request.messages || request.input || request.contents || [];
  const messages = Array.isArray(sourceMessages) ? sourceMessages.slice(-30) : [];
  const final = trace.stages.find(s => s.key === "client_response")?.data;
  const answer = asReadableText(final?.choices?.[0]?.message || final?.response || final?.output || final);
  if (!messages.length && !answer) return null;
  return (
    <details className="rounded-xl border border-black/10 dark:border-white/10" open>
      <summary className="cursor-pointer p-3 text-sm font-semibold text-text-main">AI Conversation · Tampilan mudah dibaca</summary>
      <div className="max-h-[380px] space-y-3 overflow-auto border-t border-black/10 p-3 dark:border-white/10">
        {messages.map((message, i) => {
          const role = message.role || (message.tool_call_id ? "tool" : "input");
          const content = asReadableText(message.content || message.parts || message);
          return (
            <div key={i} className={cn("rounded-lg border p-3", role === "user" ? "border-primary/25 bg-primary/5" : "border-black/10 bg-black/[0.02] dark:border-white/10 dark:bg-white/[0.02]")}>
              <div className="mb-1 text-xs font-bold uppercase tracking-wide text-text-muted">{role}</div>
              <p className="whitespace-pre-wrap break-words text-sm text-text-main">{content || "[non-text / tool payload]"}</p>
              {message.tool_calls?.length > 0 && <div className="mt-2 text-xs text-text-muted">Tool calls: {message.tool_calls.map(t => t.function?.name || t.name || "tool").join(", ")}</div>}
            </div>
          );
        })}
        {answer && <div className="rounded-lg border border-green-500/25 bg-green-500/5 p-3">
          <div className="mb-1 text-xs font-bold uppercase tracking-wide text-green-600">Assistant response</div>
          <p className="whitespace-pre-wrap break-words text-sm text-text-main">{answer}</p>
        </div>}
        <p className="text-[11px] text-text-muted">Pratinjau teks hingga 30 pesan / 6.000 karakter per bagian. Periksa JSON untuk struktur lengkap, tool arguments, dan metadata.</p>
      </div>
    </details>
  );
}

function GroupAttempts({ parentTraceId, currentTraceId, onInspectAttempt }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!parentTraceId) return;
    const controller = new AbortController();
    const load = async () => {
      setData(null);
      setError("");
      try {
        const res = await fetch("/api/usage/request-group/" + encodeURIComponent(parentTraceId), {
          signal: controller.signal, cache: "no-store", credentials: "same-origin",
        });
        const body = await res.json();
        if (!res.ok) throw new Error(body.error || "Group lookup failed");
        setData(body);
      } catch (err) {
        if (!controller.signal.aborted) setError(err?.message || "Unable to load group");
      }
    };
    void load();
    return () => controller.abort();
  }, [parentTraceId]);
  if (!parentTraceId) return null;
  return (
    <div className="rounded-xl border border-black/10 p-3 dark:border-white/10">
      <div className="text-sm font-semibold text-text-main">P1 · Retry / fallback trace graph</div>
      <div className="mb-2 break-all font-mono text-[11px] text-text-muted">{parentTraceId}</div>
      {error && <div className="text-xs text-amber-600" role="status">{error}</div>}
      {!data && !error && <div className="text-xs text-text-muted">Loading provider attempts...</div>}
      {!!data?.attempts?.length && <div className="space-y-1.5">
        {data.attempts.map((attempt, index) => (
          <button key={attempt.id} type="button" disabled={attempt.id === currentTraceId}
            onClick={() => onInspectAttempt?.({ id: attempt.id })}
            className={cn("flex w-full flex-wrap items-center gap-2 rounded-lg border px-3 py-2 text-left text-xs",
              attempt.id === currentTraceId ? "border-primary/50 bg-primary/5" :
                "border-black/10 hover:border-primary/40 dark:border-white/10")}>
            <span className="font-mono">#{attempt.attemptIndex || index + 1}</span>
            <span className="max-w-[260px] truncate text-text-main">{attempt.provider} / {attempt.model}</span>
            <span className={attempt.status === "success" ? "text-green-600" : attempt.status === "error" ? "text-red-500" : "text-amber-600"}>{attempt.status}</span>
            <span className="text-text-muted">HTTP {attempt.httpStatus ?? "—"} · {attempt.totalMs} ms</span>
            <span className="ml-auto text-primary">{attempt.id === currentTraceId ? "Current" : "Inspect"}</span>
          </button>
        ))}
      </div>}
      {data && !data.attempts?.length && <p className="text-xs text-text-muted">No retained sibling attempts.</p>}
      {data?.truncated && <p className="mt-2 text-xs text-amber-600">Showing a bounded subset of retained attempts.</p>}
    </div>
  );
}

export default function TraceInspector({ trace, parentTraceId, currentTraceId, onInspectAttempt }) {
  const stages = useMemo(() => trace?.stages || [], [trace]);
  const [selected, setSelected] = useState("client");
  const [compare, setCompare] = useState(false);
  const [filter, setFilter] = useState("");
  const [notice, setNotice] = useState("");
  const active = stages.find(stage => stage.key === selected) || stages[0];
  const previous = stages[stages.indexOf(active) - 1];
  const text = formatJSON(active?.data);
  const matches = filter.trim() ? text.split("\n").filter(line => line.toLowerCase().includes(filter.toLowerCase())) : null;
  const diff = compare && previous ? compareStages(previous.data, active?.data) : null;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setNotice("JSON berhasil disalin");
    } catch {
      setNotice("Salin tidak tersedia pada browser ini");
    }
  };
  if (!trace || !stages.length) {
    return <p className="rounded-lg border border-dashed border-black/15 p-4 text-sm text-text-muted dark:border-white/15">Trace bertahap belum tersedia untuk request lama. Data historis tidak dapat direkonstruksi.</p>;
  }
  return (
    <div className="min-w-0 space-y-4">
      <div className="rounded-xl border border-primary/20 bg-primary/[0.04] p-3">
        <div className="flex items-center gap-2 text-sm font-semibold text-text-main">
          <span className="material-symbols-outlined text-[18px]">account_tree</span>
          Request lifecycle · 6 tahap
        </div>
        <p className="mt-1 text-xs text-text-muted">
          {trace.sourceFormat || "unknown"} → {trace.targetFormat || "unknown"} · {trace.streaming ? "Streaming" : "JSON"} · HTTP {trace.upstreamStatus ?? "—"}.
          Kredensial disamarkan. Isi prompt dan respons dapat mengandung data privat.
        </p>
        <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {stages.map((stage, i) => (
            <button key={stage.key} type="button" onClick={() => { setSelected(stage.key); setFilter(""); setNotice(""); }}
              className={cn(
                "flex min-w-0 items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left text-xs transition-colors",
                active?.key === stage.key ? "border-primary/50 bg-primary/10 text-text-main" : "border-black/10 bg-surface text-text-muted hover:border-primary/30 dark:border-white/10"
              )}>
              <span className="min-w-0 truncate">{stage.name || (i + 1) + ". " + stage.key}</span>
              <span className={cn("h-2 w-2 shrink-0 rounded-full", stage.captured ? "bg-green-500" : "bg-amber-500")} title={stage.captured ? "Terekam" : "Tidak terekam"} />
            </button>
          ))}
        </div>
      </div>

      {(trace.metadata?.routingDecisions?.length > 0 || trace.metadata?.retryBudget) && (
        <div className="rounded-xl border border-black/10 p-3 dark:border-white/10">
          <div className="mb-2 text-sm font-semibold text-text-main">P2.1 · Intelligent Routing Decisions</div>
          {trace.metadata?.retryBudget && <p className="mb-2 text-xs text-text-muted">
            Provider attempts: {trace.metadata.retryBudget.used}/{trace.metadata.retryBudget.max} ·
            {trace.metadata.retryBudget.enforced ? " Enforced" : " Shadow"} ·
            {trace.metadata.retryBudget.exceeded ? " Limit exceeded" : " Within budget"}
          </p>}
          {(trace.metadata?.routingDecisions || []).map((decision,index) => (
            <div key={index} className="mb-2 rounded-lg bg-black/[0.03] p-2 text-xs text-text-muted dark:bg-white/[0.04]">
              <span className="font-semibold text-text-main">{decision.type} · {decision.mode} · {decision.decision || "score comparison"}</span>
              <div className="mt-1 break-all">
                Baseline: {decision.baseline} · Suggested: {decision.recommended} · Selected: {decision.selected}
              </div>
              <div className="mt-1">Account/model scores and P95 are available in this trace metadata.</div>
            </div>
          ))}
        </div>
      )}
      {Array.isArray(trace.metadata?.timeline) && trace.metadata.timeline.length > 0 ? (
        <div className="rounded-xl border border-black/10 p-3 dark:border-white/10">
          <div className="mb-1 text-sm font-semibold text-text-main">P1 · Request timeline dan durasi</div>
          <p className="mb-3 text-xs text-text-muted">Milestone relatif terhadap request masuk. Durasi segmen = sejak milestone sebelumnya; bukan waktu CPU eksklusif.</p>
          <div className="space-y-2">
            {trace.metadata.timeline.slice(0, 80).map((event, index) => {
              const segment = Number.isFinite(event.sincePreviousMs) ? Math.max(0, event.sincePreviousMs) : 0;
              const total = Number.isFinite(event.afterMs) ? Math.max(0, event.afterMs) : 0;
              const maxDuration = Math.max(1, ...trace.metadata.timeline.map(row =>
                Number.isFinite(row.sincePreviousMs) ? row.sincePreviousMs : 0));
              return <div key={index} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 text-xs">
                <span className="break-words font-medium text-text-main">{index + 1}. {String(event.kind || "milestone").replaceAll("_", " ")}</span>
                <span className="whitespace-nowrap font-mono text-text-muted">+{total} ms · Δ{segment} ms{event.status ? " · HTTP " + event.status : ""}</span>
                <div className="col-span-2 h-1.5 overflow-hidden rounded-full bg-black/5 dark:bg-white/10" title={event.at || ""}>
                  <div className="h-full rounded-full bg-primary/70" style={{ width: Math.max(1, Math.round(segment / maxDuration * 100)) + "%" }} />
                </div>
              </div>;
            })}
          </div>
        </div>
      ) : Array.isArray(trace.metadata?.events) && trace.metadata.events.length > 0 ? (
        <div className="rounded-xl border border-black/10 p-3 dark:border-white/10">
          <div className="mb-3 text-sm font-semibold text-text-main">Upstream attempt timeline (legacy)</div>
          <div className="space-y-2">
            {trace.metadata.events.slice(0, 50).map((event, index) => (
              <div key={index} className="flex flex-wrap items-center justify-between gap-2 text-xs text-text-muted">
                <span className="font-medium text-text-main">{index + 1}. {event.kind || "request"}</span>
                <span>HTTP {event.status ?? "—"} · +{event.afterMs ?? "—"}ms</span>
              </div>
            ))}
          </div>
        </div>
      ) : null}
      <GroupAttempts parentTraceId={parentTraceId || trace.metadata?.routeGroup?.parentTraceId}
        currentTraceId={currentTraceId} onInspectAttempt={onInspectAttempt} />
      <ConversationPreview trace={trace} />

      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-semibold text-text-main">{active?.name}</span>
        <span className="rounded-md border border-black/10 px-2 py-0.5 text-[11px] text-text-muted dark:border-white/10">{active?.captured ? "Captured" : "Unavailable"}</span>
        <div className="ml-auto flex flex-wrap gap-2">
          <button type="button" onClick={() => setCompare(v => !v)} className={cn("rounded-lg border px-2.5 py-1.5 text-xs", compare ? "border-primary bg-primary/10 text-text-main" : "border-black/10 dark:border-white/10")}>Compare previous</button>
          <button type="button" onClick={copy} className="rounded-lg border border-black/10 px-2.5 py-1.5 text-xs dark:border-white/10">Copy JSON</button>
        </div>
      </div>
      <input type="search" value={filter} onChange={e => setFilter(e.target.value)}
        aria-label="Cari field JSON" placeholder="Cari key, value, error, model, tool..."
        className="w-full rounded-lg border border-black/10 bg-surface px-3 py-2 text-sm text-text-main outline-none focus:border-primary/50 dark:border-white/10" />
      {notice && <p role="status" className="text-xs text-text-muted">{notice}</p>}
      {active?.captured ? (
        <pre className="max-h-[440px] max-w-full overflow-auto whitespace-pre rounded-lg border border-black/10 bg-black/[0.03] p-3 font-mono text-[11px] leading-5 text-text-main dark:border-white/10 dark:bg-white/[0.03]">
          {matches ? matches.join("\n") || "[Tidak ada baris yang cocok]" : text}
        </pre>
      ) : (
        <div className="rounded-lg border border-dashed border-black/10 p-4 text-sm text-text-muted dark:border-white/10">
          Tahap ini tidak tercatat untuk request tersebut. Pada streaming, cuplikan byte provider hanya tersedia jika inspeksi trace diaktifkan saat request berlangsung.
        </div>
      )}
      {compare && previous && (
        <div className="space-y-2">
          <h4 className="text-sm font-semibold text-text-main">Perbedaan terhadap tahap sebelumnya: {previous.name}</h4>
          {diff ? (
            <>
              <p className="text-xs text-text-muted">{diff.length} field berubah · tambah/hapus/ubah berdasarkan jalur JSON (bukan perbedaan semantik).</p>
              <div className="max-h-[290px] overflow-auto rounded-lg border border-black/10 dark:border-white/10">
                {diff.slice(0, 150).map((change, i) => (
                  <div key={change.path + i} className="border-b border-black/5 px-3 py-2 text-xs last:border-0 dark:border-white/5">
                    <span className={cn("mr-2 font-semibold", change.kind === "added" ? "text-green-600" : change.kind === "removed" ? "text-red-500" : "text-amber-600")}>{change.kind.toUpperCase()}</span>
                    <span className="break-all font-mono text-text-main">{change.path}</span>
                    <div className="mt-1 break-all font-mono text-text-muted">Before: {change.before || "—"}</div>
                    <div className="break-all font-mono text-text-muted">After: {change.after || "—"}</div>
                  </div>
                ))}
              </div>
              {diff.length > 150 && <p className="text-xs text-text-muted">Menampilkan 150 perubahan pertama.</p>}
            </>
          ) : <p className="text-xs text-text-muted">Kedua tahap harus terekam agar dapat dibandingkan.</p>}
        </div>
      )}
    </div>
  );
}
