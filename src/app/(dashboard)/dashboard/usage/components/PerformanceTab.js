"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Card from "@/shared/components/Card";

const num = v => v == null ? "—" : Number(v).toLocaleString("en-US");
const ms = v => v == null ? "—" : num(v) + " ms";
const percent = v => v == null ? "—" : v + "%";

export default function PerformanceTab() {
  const router = useRouter();
  const [hours, setHours] = useState("24");
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [expandedGroup, setExpandedGroup] = useState("");
  const [query, setQuery] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    async function load() {
      try {
        const response = await fetch("/api/usage/performance?hours=" + hours, {
          signal: controller.signal, cache: "no-store", credentials: "same-origin",
        });
        const json = await response.json();
        if (!response.ok) throw new Error(json.error || "Analitik tidak tersedia");
        if (active) { setData(json); setError(""); }
      } catch (e) {
        if (active && e.name !== "AbortError") setError(e.message);
      } finally { if (active) setLoading(false); }
    }
    load();
    const interval = setInterval(load, 15000);
    return () => { active = false; controller.abort(); clearInterval(interval); };
  }, [hours]);
  const filter = x => x.key.toLowerCase().includes(query.trim().toLowerCase());
  const providers = (data?.providers || []).filter(filter);
  const models = (data?.models || []).filter(filter);
  const accounts = (data?.accounts || []).filter(filter);
  return (
    <div className="space-y-5">
      <Card padding="md">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-text-main">Provider Performance & Reliability</h2>
            <p className="mt-1 text-xs text-text-muted">Menggunakan sampel log yang disimpan · refresh setiap 15 detik · tidak memuat isi percakapan</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
          <a className="rounded-lg border border-black/10 px-3 py-2 text-xs text-primary hover:bg-primary/5 dark:border-white/10"
             href={"/api/usage/performance?hours=" + hours + "&format=csv"}>Export CSV (tanpa prompt)</a>
          <select value={hours} onChange={e => { setHours(e.target.value); setLoading(true); }}
            className="rounded-lg border border-black/15 bg-surface px-3 py-2 text-sm text-text-main dark:border-white/15"
            aria-label="Rentang metrik">
            {[["1", "1 jam"], ["24", "24 jam"], ["168", "7 hari"], ["720", "30 hari"]].map(([v,n]) => <option key={v} value={v}>{n}</option>)}
          </select>
          </div>
        </div>
        {loading && <p className="mt-3 text-sm text-text-muted">Memuat metrik...</p>}
        {error && <p role="alert" className="mt-3 text-sm text-red-500">{error}</p>}
        {data && <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
          {[
            ["Request direkam", data.sampleCount],
            ["Provider teramati", data.providers.length],
            ["Model teramati", data.models.length],
            ["Grup retry/fallback", data.groups.filter(g => g.fallbackCount > 0).length],
          ].map(([label,value]) => (
            <div key={label} className="rounded-lg border border-black/10 bg-black/[0.02] p-3 dark:border-white/10 dark:bg-white/[0.02]">
              <div className="text-xs text-text-muted">{label}</div>
              <div className="mt-1 font-mono text-2xl font-semibold text-text-main">{num(value)}</div>
            </div>
          ))}
        </div>}
        {data && <p className="mt-3 text-xs text-text-muted">{data.note} {data.sampled && "Batas sampel tercapai; periode ini belum lengkap."} Data historis sebelum implementasi P1 belum memiliki relasi grup.</p>}
      </Card>

      <Card padding="md">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-sm font-semibold text-text-main">Ranking Provider dan Model</h3>
          <input value={query} onChange={e => setQuery(e.target.value)}
            className="min-w-0 rounded-lg border border-black/10 bg-surface px-3 py-2 text-xs text-text-main dark:border-white/10"
            placeholder="Cari provider/model..." aria-label="Cari provider dan model"/>
        </div>
        <div className="space-y-5">
          {[["Provider", providers], ["Model", models], ["Account (ID tersamarkan)", accounts]].map(([title, rows]) => (
            <div key={title}>
              <h4 className="mb-2 text-xs font-semibold uppercase tracking-wider text-text-muted">{title}</h4>
              <div className="overflow-x-auto rounded-lg border border-black/10 dark:border-white/10">
                <table className="w-full min-w-[820px] text-left text-xs">
                  <thead className="bg-black/[0.04] text-text-muted dark:bg-white/[0.05]">
                    <tr>{["Nama", "Total", "Sukses", "Gagal", "429", "P50", "P95", "P99", "TTFT P95", "Input", "Cached", "Output", "Est. USD"].map(x => <th key={x} className="px-3 py-2 font-medium">{x}</th>)}</tr>
                  </thead>
                  <tbody>
                    {rows.map(x => <tr key={x.key} className="border-t border-black/5 dark:border-white/5">
                      <td className="max-w-[260px] break-all px-3 py-2 font-medium text-text-main">{x.key}</td>
                      <td className="px-3 py-2">{num(x.requests)}</td>
                      <td className="px-3 py-2">{percent(x.successRate)}</td>
                      <td className="px-3 py-2">{num(x.error)}</td>
                      <td className="px-3 py-2">{num(x.rateLimited)}</td>
                      <td className="px-3 py-2 font-mono">{ms(x.latency.p50)}</td>
                      <td className="px-3 py-2 font-mono">{ms(x.latency.p95)}</td>
                      <td className="px-3 py-2 font-mono">{ms(x.latency.p99)}</td>
                      <td className="px-3 py-2 font-mono">{ms(x.ttft.p95)}</td>
                      <td className="px-3 py-2 font-mono">{num(x.tokens.input)}</td>
                      <td className="px-3 py-2 font-mono">{num(x.tokens.cacheRead)}</td>
                      <td className="px-3 py-2 font-mono">{num(x.tokens.output)}</td>
                      <td className="px-3 py-2 font-mono">{x.estimatedCostUsd == null ? "—" : "$" + x.estimatedCostUsd.toFixed(4)}</td>
                    </tr>)}
                    {!rows.length && <tr><td colSpan={13} className="p-4 text-text-muted">Belum ada rekaman yang sesuai.</td></tr>}
                  </tbody>
                </table>
              </div>
            </div>
          ))}
        </div>
      </Card>

      <Card padding="md">
        <h3 className="text-sm font-semibold text-text-main">Request Groups · Retry & Fallback</h3>
        <p className="mb-4 mt-1 text-xs text-text-muted">Pilih grup untuk membuka semua percobaan. ID tiap percobaan dapat dipakai di Request Trace Explorer.</p>
        <div className="space-y-3">
          {(data?.groups || []).map(group => <div key={group.parentTraceId} className="rounded-lg border border-black/10 dark:border-white/10">
            <button type="button" onClick={() => setExpandedGroup(v => v === group.parentTraceId ? "" : group.parentTraceId)}
              className="flex w-full flex-wrap items-center justify-between gap-2 p-3 text-left text-xs hover:bg-black/[0.02] dark:hover:bg-white/[0.02]">
              <span className="font-mono text-text-main">{group.parentTraceId}</span>
              <span className="text-text-muted">{group.comboName || "Direct"} · {group.strategy} · {group.attemptCount} attempt · {group.latestStatus}</span>
            </button>
            {expandedGroup === group.parentTraceId && <div className="space-y-2 border-t border-black/10 p-3 dark:border-white/10">
              {group.attempts.map((attempt, i) => <div key={attempt.traceId + i} className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="text-text-main">{attempt.attemptIndex}. {attempt.provider}/{attempt.model}</span>
                <span className="text-text-muted">{attempt.accountTag ? "Account #" + attempt.accountTag + " · " : ""}{attempt.status} · HTTP {attempt.httpStatus || "—"} · {ms(attempt.totalMs)}</span>
                <button type="button" className="text-primary underline underline-offset-2" onClick={() =>
                  router.push("/dashboard/usage?tab=details&traceId=" + encodeURIComponent(attempt.traceId))}>
                  Inspect {attempt.traceId.slice(0, 14)}…
                </button>
              </div>)}
            </div>}
          </div>)}
          {data && !data.groups.length && <p className="text-xs text-text-muted">Belum ada grup P1 yang terekam. Permintaan baru akan muncul setelah diproses.</p>}
        </div>
      </Card>
    </div>
  );
}
