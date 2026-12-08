"use client";

import type { Lang } from "@/lib/useLang";

/**
 * Shared text-to-speech for every "सुनें / Listen" button.
 * Uses the browser voice today; swap the body for Bhashini later without
 * touching any screen. Returns false when the device cannot speak.
 */
export function speak(
  text: string,
  lang: Lang,
  handlers: { onEnd?: () => void } = {}
): boolean {
  if (typeof window === "undefined" || !("speechSynthesis" in window) || !text) {
    return false;
  }
  try {
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = lang === "hi" ? "hi-IN" : "en-IN";
    utter.rate = 0.92;
    const voice = window.speechSynthesis
      .getVoices()
      .find((v) => v.lang.toLowerCase().startsWith(lang === "hi" ? "hi" : "en-in"));
    if (voice) utter.voice = voice;
    utter.onend = () => handlers.onEnd?.();
    utter.onerror = () => handlers.onEnd?.();
    window.speechSynthesis.speak(utter);
    return true;
  } catch {
    return false;
  }
}

export function stopSpeaking() {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
  try {
    window.speechSynthesis.cancel();
  } catch {
    // ignore
  }
}
