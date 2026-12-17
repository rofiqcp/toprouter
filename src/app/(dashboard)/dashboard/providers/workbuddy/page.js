"use client";

import { useEffect, useState } from "react";
import Link from "next/link";

async function readWorkbuddyStatus() {
  const response = await fetch("/api/integrations/workbuddy", { cache: "no-store" });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

export default function WorkBuddyConnectionsPage() {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const load = () => readWorkbuddyStatus()
    .then(value => { setData(value); setError(""); })
    .catch(() => setError("Unable to load WorkBuddy connection status."));
  useEffect(() => {
    readWorkbuddyStatus().then(setData).catch(() => setError("Unable to load WorkBuddy connection status."));
  }, []);

  return (
    <div className="max-w-3xl space-y-5">
      <Link href="/dashboard/providers" className="text-sm text-primary">← Providers</Link>
      <h1 className="text-2xl font-semibold">WorkBuddy Open API</h1>
      <p className="text-sm text-text-muted">
        Connect your WorkBuddy account using the official third-party OAuth authorization.
        This connection manages WorkBuddy local assistant access; it is not the CodeBuddy LLM gateway.
      </p>
      <div className="rounded-xl border border-border p-5 space-y-4">
        {error && <p role="alert" className="text-red-600">{error}</p>}
        {!data ? <p className="text-text-muted">Checking configuration…</p> : (
          <>
            <p className="text-sm">Developer app: <strong>{data.configured ? "Configured" : "Not configured"}</strong></p>
            <p className="text-xs text-text-muted break-all">Register this OAuth callback URL with WorkBuddy: {data.callbackUrl}</p>
            {data.configured ? (
              <a href="/api/integrations/workbuddy?action=authorize"
                className="inline-block rounded-lg bg-primary px-4 py-2 text-sm text-white">
                Connect WorkBuddy account
              </a>
            ) : (
              <p className="text-sm text-text-muted">
                Register and enable an application at the WorkBuddy Open Platform, then configure
                WORKBUDDY_CLIENT_ID and WORKBUDDY_CLIENT_SECRET on the TopRouter server.
              </p>
            )}
            <div className="space-y-2">
              <h2 className="font-medium">Connected accounts</h2>
              {data.accounts.length ? data.accounts.map(account => (
                <div key={account.id} className="rounded-lg border border-border p-3 text-sm">
                  <strong>{account.name || "WorkBuddy"}</strong>
                  <p>Status: {account.status}; local assistant {account.online == null ? "not verified" : account.online ? "online" : "offline"}</p>
                </div>
              )) : <p className="text-sm text-text-muted">No authorized WorkBuddy accounts in TopRouter.</p>}
            </div>
          </>
        )}
        <button type="button" onClick={load} className="rounded-lg border border-border px-3 py-2 text-sm">Refresh status</button>
      </div>
    </div>
  );
}
