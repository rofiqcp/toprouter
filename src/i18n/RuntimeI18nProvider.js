"use client";

import { useEffect } from "react";
import { initRuntimeI18n } from "./runtime";

export function RuntimeI18nProvider({ children }) {
  // Runtime observes inserted nodes; LanguageSwitcher reloads explicitly on locale change.
  useEffect(() => { void initRuntimeI18n(); }, []);
  return <>{children}</>;
}
