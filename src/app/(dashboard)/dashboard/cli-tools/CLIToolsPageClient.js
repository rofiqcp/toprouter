"use client";

import { useState, useEffect } from "react";

import { CLI_TOOLS, MITM_TOOLS } from "@/shared/constants/cliTools";
import { MitmLinkCard } from "./components";
import ToolSummaryCard from "./components/ToolSummaryCard";

const ALL_STATUSES_URL = "/api/cli-tools/all-statuses";

export default function CLIToolsPageClient({ machineId }) {
  const [failed,setFailed] = useState(false);
  const [attempt,retry] = useState(0);
  const [loading, setLoading] = useState(true);
  const [toolStatuses, setToolStatuses] = useState({});

  useEffect(() => {
    let mounted = true;
    const controller = new AbortController();
    fetch(ALL_STATUSES_URL, {signal:AbortSignal.any([controller.signal,AbortSignal.timeout(15000)])})
      .then(response => {
        if (!response.ok) throw Error("Status unavailable");
        return response.json();
      })
      .then(data => { if(mounted) setToolStatuses(data); })
      .catch(() => { if(mounted) setFailed(true); })
      .finally(() => { if(mounted) setLoading(false); });
    return () => { mounted = false; controller.abort(); };
  }, [attempt]);

  const regularTools = Object.entries(CLI_TOOLS);
  const mitmTools = Object.entries(MITM_TOOLS);

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-6 px-1 sm:px-0">
      {loading && <p role="status">Checking installed tools…</p>}
      {failed && <p role="alert">Tool status unavailable. <button className="underline" onClick={() => {setFailed(false);setLoading(true);retry(n=>n+1);}}>Retry</button></p>}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 sm:gap-4">
        {regularTools.map(([toolId, tool]) => (
          <ToolSummaryCard key={toolId} toolId={toolId} tool={tool} status={toolStatuses[toolId]} />
        ))}
      </div>
      <div className="flex flex-col gap-3 sm:gap-4">
        <div className="flex items-center gap-2 px-1">
          <span className="material-symbols-outlined text-[18px] text-primary">security</span>
          <h2 className="text-sm font-semibold text-text-main">MITM Tools</h2>
        </div>
        {loading && <p role="status">Checking installed tools…</p>}
      {failed && <p role="alert">Tool status unavailable. <button className="underline" onClick={() => {setFailed(false);setLoading(true);retry(n=>n+1);}}>Retry</button></p>}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 sm:gap-4">
          {mitmTools.map(([toolId, tool]) => (
            <MitmLinkCard key={toolId} tool={tool} />
          ))}
        </div>
      </div>
    </div>
  );
}
