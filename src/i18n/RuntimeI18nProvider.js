"use client";

import { useEffect, useReducer } from "react";
import { initRuntimeI18n, onLocaleChange } from "./runtime";
import { getPreferredLocale } from "./preference";

export function RuntimeI18nProvider({ children }) {
  // Re-render once translations land and whenever the locale changes, so
  // translate() calls inside components pick up the loaded dictionary.
  // Route changes need no full-DOM rescan: the runtime's MutationObserver
  // translates inserted nodes, and LanguageSwitcher reloads explicitly on
  // locale change.
  const [, rerender] = useReducer((n) => n + 1, 0);

  useEffect(() => {
    let active = true;
    initRuntimeI18n().then(() => {
      if (active) rerender();
    }).catch(() => {});
    document.documentElement.lang = getPreferredLocale();
    const unsubscribe = onLocaleChange(() => {
      if (active) rerender();
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  return <>{children}</>;
}
