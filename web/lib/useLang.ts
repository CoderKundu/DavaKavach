"use client";

import { useCallback, useEffect, useState } from "react";

export type Lang = "hi" | "en";

const LANG_STORAGE_KEY = "dk_lang";
const LANG_EVENT = "dk_lang_change";

/**
 * Shared Hindi/English language hook persisted in localStorage (`dk_lang`).
 * Keeps language consistent across `/`, `/scan`, `/voice`, and tab switches.
 */
export function useLang(defaultLang: Lang = "hi"): [Lang, (next: Lang) => void] {
  const [lang, setLangState] = useState<Lang>(defaultLang);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const saved = window.localStorage.getItem(LANG_STORAGE_KEY);
    if (saved === "hi" || saved === "en") {
      setLangState(saved);
      document.documentElement.lang = saved;
    }

    const onStorage = (e: StorageEvent) => {
      if (e.key === LANG_STORAGE_KEY && (e.newValue === "hi" || e.newValue === "en")) {
        setLangState(e.newValue);
        document.documentElement.lang = e.newValue;
      }
    };
    const onCustom = (e: Event) => {
      const val = (e as CustomEvent<Lang>).detail;
      if (val === "hi" || val === "en") setLangState(val);
    };

    window.addEventListener("storage", onStorage);
    window.addEventListener(LANG_EVENT, onCustom);
    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener(LANG_EVENT, onCustom);
    };
  }, []);

  const setLang = useCallback((next: Lang) => {
    setLangState(next);
    if (typeof window !== "undefined") {
      window.localStorage.setItem(LANG_STORAGE_KEY, next);
      // Screen readers pick their voice from <html lang>.
      document.documentElement.lang = next;
      window.dispatchEvent(new CustomEvent<Lang>(LANG_EVENT, { detail: next }));
    }
  }, []);

  return [lang, setLang];
}
