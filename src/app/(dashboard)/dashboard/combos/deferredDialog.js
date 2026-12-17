"use client";
import { useEffect, useState } from "react";

// Keep module loading independent of React's Suspense reveal delay.
// Only component code is shared. Each open gets a fresh form and draft.
function deferredDialog(importModule) {
  let ready;
  let pending;
  function preload() {
    if (!pending) {
      pending = importModule().then(module => {
        ready = module.default;
        return module;
      }).catch(() => {
        pending = undefined;
        return null;
      });
    }
    return pending;
  }

  function Dialog(props) {
    const [Loaded, setLoaded] = useState(() => ready);
    const [failed, setFailed] = useState(false);
    const [attempt, setAttempt] = useState(0);
    useEffect(() => {
      if (Loaded) return;
      let active = true;
      preload().then(module => {
        if (!active) return;
        if (module) setLoaded(() => module.default);
        else setFailed(true);
      });
      return () => { active = false; };
    }, [Loaded, attempt]);

    if (Loaded) return <Loaded {...props} />;
    return (
      <div role={failed ? "alert" : "status"} className="fixed bottom-4 right-4 z-[60] rounded-lg bg-surface p-3 shadow-lg">
        {failed ? "Could not load dialog. " : "Loading… "}
        {failed && <button type="button" onClick={() => { setFailed(false); setAttempt(n => n + 1); }}>Retry</button>}
        <button type="button" className="ml-3" onClick={props.onClose}>Cancel</button>
      </div>
    );
  }
  return [Dialog, preload];
}

export const [ComboFormModal, loadEditor] = deferredDialog(() => import("./ComboEditor"));
export const [ModelSelectModal, loadPicker] = deferredDialog(() => import("@/shared/components/ModelSelectModal"));
