"use client";

import { useEffect, useRef, useState } from "react";
import { Modal, Button, Input } from "@/shared/components";

const URL = "/api/oauth/qwen-cli/subscription-flow";
const POLL_INTERVAL_MS = 2500;
const SESSION_TIMEOUT_MS = 10 * 60 * 1000;

async function requestJson(url, options, providerName = "Qwen CLI") {
  const res = await fetch(url, { cache: "no-store", ...options });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const error = new Error(data.error || providerName + " authorization failed (HTTP " + res.status + ").");
    error.status = res.status;
    throw error;
  }
  return data;
}

export default function QwenOAuthModal({ isOpen, onSuccess, onClose, popupRef, providerName = "Qwen CLI", endpoint = URL, region = null }) {
  const isCodebuddy = providerName === "CodeBuddy";
  const [step, setStep] = useState("starting");
  const [authUrl, setAuthUrl] = useState("");
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const successRef = useRef(onSuccess);
  const closeRef = useRef(onClose);
  const lastOpenedRef = useRef("");

  useEffect(() => {
    successRef.current = onSuccess;
    closeRef.current = onClose;
  }, [onSuccess, onClose]);

  useEffect(() => {
    if (!isOpen) return undefined;
    let active = true;
    let flowId = "";
    let completed = false;
    const updateAuthUrl = (value) => {
      if (!active || !value) return;
      setAuthUrl(value);
      if (isCodebuddy) return;
      try {
        const popup = popupRef?.current;
        if (popup && !popup.closed && lastOpenedRef.current !== value) {
          popup.location.replace(value);
          lastOpenedRef.current = value;
        }
      } catch {
        // The URL remains available for manual browser authorization.
      }
    };

    const start = async () => {
      try {
        const flow = await requestJson(endpoint, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "start", ...(region ? { region } : {}) }),
        }, providerName);
        flowId = flow.id;
        if (!active) {
          if (flowId) void fetch(endpoint + "?id=" + encodeURIComponent(flowId), { method: "DELETE" }).catch(() => {});
          return;
        }
        if (!flowId) throw new Error("Could not start " + providerName + " authorization.");
        updateAuthUrl(flow.authorizationUrl);
        setStep("waiting");

        const deadline = Date.now() + SESSION_TIMEOUT_MS;
        let pollFailures = 0;
        while (active && Date.now() < deadline) {
          await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
          if (!active) break;
          let status;
          try {
            status = await requestJson(endpoint + "?id=" + encodeURIComponent(flowId), undefined, providerName);
            pollFailures = 0;
          } catch (reason) {
            if (!isCodebuddy || ++pollFailures >= 3 || reason.status === 404 || reason.status === 401 || reason.status === 403) throw reason;
            continue;
          }
          if (!active) break;
          updateAuthUrl(status.authorizationUrl);
          if (status.status === "error") throw new Error(providerName + " authorization failed: " + (status.error || "unknown error"));
          if (status.status !== "ready") continue;

          setStep("verifying");
          const result = await requestJson(endpoint, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action: "complete", id: flowId }),
          }, providerName);
          if (!active) break;
          if (!result.success) throw new Error("Unable to connect the authorized " + providerName + " account.");
          completed = true;
          setStep("success");
          successRef.current?.();
          return;
        }
        if (active) throw new Error("Authorization expired. Select Retry to start a new session.");
      } catch (reason) {
        if (active) {
          setError(reason?.message || providerName + " authorization failed.");
          setStep("error");
        }
      }
    };

    void start();
    return () => {
      active = false;
      if (flowId && !completed) {
        void fetch(endpoint + "?id=" + encodeURIComponent(flowId), { method: "DELETE" }).catch(() => {});
      }
    };
  }, [isOpen, attempt, popupRef, endpoint, providerName, region, isCodebuddy]);

  const retry = () => {
    lastOpenedRef.current = "";
    setAuthUrl("");
    setError("");
    setCopied(false);
    setStep("starting");
    setAttempt((value) => value + 1);
  };

  const copy = async () => {
    if (!authUrl) return;
    try {
      await navigator.clipboard.writeText(authUrl);
      setCopied(true);
    } catch {
      setError("Unable to copy the URL. Select the address and copy it manually.");
    }
  };

  const open = () => {
    if (!authUrl || isCodebuddy) return;
    try {
      if (popupRef?.current && !popupRef.current.closed) {
        popupRef.current.location.replace(authUrl);
        popupRef.current.focus();
      } else {
        popupRef.current = window.open(authUrl, "qwen_subscription_oauth", "popup,width=540,height=700");
      }
    } catch {
      window.open(authUrl, "_blank", "noopener,noreferrer");
    }
  };

  return (
    <Modal isOpen={isOpen} title={"Connect " + providerName}
      onClose={() => closeRef.current?.()} closeOnOverlay
      footer={
        <>
          {step === "error" && <Button size="sm" variant="secondary" icon="refresh" onClick={retry}>Retry</Button>}
          <Button size="sm" variant="secondary" onClick={() => closeRef.current?.()}>Cancel</Button>
        </>
      }>
      <div className="space-y-4 text-sm">
        {(step === "starting" || step === "waiting" || step === "verifying") && (
          <div className="flex items-center gap-2 rounded-lg border border-border bg-sidebar/50 px-3 py-2">
            <span className="material-symbols-outlined animate-spin text-base text-primary">progress_activity</span>
            <span>{step === "verifying" ? "Verifying " + providerName + " account…" : isCodebuddy ? "Waiting for authorization in your private browser…" : "Waiting for popup authorization…"}</span>
          </div>
        )}
        <div className="flex items-center gap-3">
          <div className="h-px flex-1 bg-border" />
          <span className="text-xs uppercase tracking-wider text-text-muted">{isCodebuddy ? "Manual authorization" : "Or open authorization URL manually"}</span>
          <div className="h-px flex-1 bg-border" />
        </div>
        <div>
          <p className="mb-2 font-medium">{isCodebuddy ? "Step 1: Copy URL and open in a private browser window" : "Step 1: Open this URL in your browser"}</p>
          <div className="flex gap-2">
            <Input value={authUrl} readOnly placeholder="Preparing authorization URL…"
              className="min-w-0 flex-1 font-mono text-xs" />
            <Button size="sm" variant="secondary" icon={copied ? "check" : "content_copy"}
              disabled={!authUrl} onClick={copy}>Copy</Button>
            {!isCodebuddy && <Button size="sm" variant="secondary" icon="open_in_new"
              disabled={!authUrl} onClick={open}>Open</Button>}
          </div>
        </div>
        <div>
          <p className="mb-2 font-medium">Step 2: Approve the connection in your browser</p>
          <p className="text-xs text-text-muted">
            {isCodebuddy
              ? "Use a new private window (close any existing private windows first), sign in with the intended new account, and approve CodeBuddy Code. Existing accounts will not be added again."
              : "Sign in and approve Qwen Code. This window will complete the connection automatically."}
          </p>
        </div>
        {step === "success" && (
          <p role="status" className="text-green-600 dark:text-green-400">{providerName} connected successfully.</p>
        )}
        {error && <p role="alert" className="break-words text-red-600 dark:text-red-400">{error}</p>}
      </div>
    </Modal>
  );
}
