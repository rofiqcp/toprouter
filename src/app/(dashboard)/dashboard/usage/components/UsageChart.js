"use client";

import { useState, useEffect, useRef } from "react";
import PropTypes from "prop-types";
import {
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  Legend,
} from "recharts";
import Card from "@/shared/components/Card";

import { fmtCompactTokens as fmtTokens } from "./tokenDisplay.js";

const fmtCost = (n) => `$${(n || 0).toFixed(4)}`;

export default function UsageChart({ period = "7d", refreshKey = 0 }) {
  // Data stays on screen during live refreshes; only a period change shows "Loading...".
  const [loaded, setLoaded] = useState({ period: null, data: [] });
  const [viewMode, setViewMode] = useState("tokens");
  const requestRef = useRef({ period, seq: 0, applied: 0 });

  useEffect(() => {
    const state = requestRef.current;
    state.period = period;
    const seq = ++state.seq;
    // Live refreshes are never aborted by the next one (continuous traffic would
    // starve the chart); stale or out-of-order responses are dropped instead.
    fetch("/api/usage/chart?period=" + encodeURIComponent(period) + (refreshKey ? "&fresh=1" : ""), { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error("HTTP " + res.status))))
      .then((json) => {
        if (!Array.isArray(json) || period !== state.period || seq < state.applied) return;
        state.applied = seq;
        setLoaded({ period, data: json });
      })
      .catch((e) => {
        console.error("Failed to fetch chart data:", e);
        if (period !== state.period) return;
        setLoaded((prev) => (prev.period === period ? prev : { period, data: [] }));
      });
  }, [period, refreshKey]);

  const loading = loaded.period !== period;
  const data = loaded.data;
  const hasData = data.some((d) => d.tokens > 0 || d.cost > 0);

  return (
    <Card className="flex min-w-0 flex-col gap-3 p-3 sm:p-4">
      <div className="grid w-full grid-cols-2 items-center gap-1 rounded-full lg-inset p-1 sm:w-auto sm:self-start">
        {[{ value: "tokens", label: "Tokens" }, { value: "cost", label: "Cost" }].map((m) => (
          <button
            key={m.value}
            type="button"
            aria-pressed={viewMode === m.value}
            onClick={() => setViewMode(m.value)}
            className={`px-3 py-1 rounded-full text-sm font-medium transition-colors ${viewMode === m.value ? "bg-[#e56a4a] text-white shadow-sm" : "text-text-muted hover:text-text-main hover:bg-surface-2"}`}
          >
            {m.label}
          </button>
        ))}
      </div>

      {loading ? (
        <div className="h-48 flex items-center justify-center text-text-muted text-sm">Loading...</div>
      ) : !hasData ? (
        <div className="h-48 flex items-center justify-center text-text-muted text-sm">No data for this period</div>
      ) : (
        <ResponsiveContainer width="100%" height={220}>
          <AreaChart data={data} margin={{ top: 4, right: 8, left: 0, bottom: 0 }}>
            <defs>
              <linearGradient id="gradTokens" x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%" stopColor="#6366f1" stopOpacity={0.25} />
                <stop offset="95%" stopColor="#6366f1" stopOpacity={0} />
              </linearGradient>
              <linearGradient id="gradCost" x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%" stopColor="#f59e0b" stopOpacity={0.25} />
                <stop offset="95%" stopColor="#f59e0b" stopOpacity={0} />
              </linearGradient>
            </defs>
            <CartesianGrid stroke="var(--color-border)" strokeDasharray="3 3" strokeOpacity={0.6} />
            <XAxis
              dataKey="label"
              tick={{ fontSize: 10, fill: "currentColor", fillOpacity: 0.5 }}
              tickLine={false}
              axisLine={false}
              interval="preserveStartEnd"
            />
            <YAxis
              tick={{ fontSize: 10, fill: "currentColor", fillOpacity: 0.5 }}
              tickLine={false}
              axisLine={false}
              tickFormatter={viewMode === "tokens" ? fmtTokens : fmtCost}
              width={50}
            />
            <Tooltip
              contentStyle={{
                backgroundColor: "var(--color-surface)",
                border: "1px solid var(--color-border)",
                borderRadius: "12px",
                boxShadow: "var(--lg-shadow)",
                fontSize: "12px",
                color: "var(--color-text-main)",
              }}
              formatter={(value, name) =>
                name === "tokens" ? [fmtTokens(value), "Tokens"] : [fmtCost(value), "Cost"]
              }
            />
            {viewMode === "tokens" ? (
              <Area
                type="monotone"
                dataKey="tokens"
                stroke="#6366f1"
                strokeWidth={2}
                fill="url(#gradTokens)"
                dot={false}
                activeDot={{ r: 4 }}
                isAnimationActive={false}
              />
            ) : (
              <Area
                type="monotone"
                dataKey="cost"
                stroke="#f59e0b"
                strokeWidth={2}
                fill="url(#gradCost)"
                dot={false}
                activeDot={{ r: 4 }}
                isAnimationActive={false}
              />
            )}
          </AreaChart>
        </ResponsiveContainer>
      )}
    </Card>
  );
}

UsageChart.propTypes = {
  period: PropTypes.string,
  refreshKey: PropTypes.number,
};
