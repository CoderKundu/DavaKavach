"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { LineResult, SchemeCard } from "@/lib/levels";
import {
  buildStructuredVoicePlan,
  type VoiceHoldStop,
  type VoiceLang,
  type VoiceNearbyHints,
  type VoicePlanKind,
} from "@/lib/plan-voice";

type PlaybackMode = "idle" | "loading" | "playing" | "paused";
type VoiceSource = "gemini" | "device" | null;

function formatClock(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
}

export default function PlanVoiceGuide({
  lines,
  schemes,
  selectedPlan,
  lang,
  onChangeLang,
  holds,
  missedMedicines,
  hasSearch,
  nearby,
  externalPlaySignal,
}: {
  lines: LineResult[];
  schemes: SchemeCard[];
  selectedPlan: VoicePlanKind;
  lang: VoiceLang;
  onChangeLang: (next: VoiceLang) => void;
  holds?: VoiceHoldStop[];
  missedMedicines?: string[];
  hasSearch?: boolean;
  nearby?: VoiceNearbyHints;
  externalPlaySignal?: number;
}) {
  const hi = lang === "hi";
  const [mode, setMode] = useState<PlaybackMode>("idle");
  const [source, setSource] = useState<VoiceSource>(null);
  const [statusNote, setStatusNote] = useState<string | null>(null);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [showSteps, setShowSteps] = useState(true);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioCacheRef = useRef<Map<string, string>>(new Map());
  const activeSigRef = useRef<string>("");
  const abortRef = useRef<AbortController | null>(null);
  const lastExternalSignalRef = useRef<number>(externalPlaySignal ?? 0);

  const plan = useMemo(
    () =>
      buildStructuredVoicePlan({
        lines,
        schemes,
        selectedPlan,
        lang,
        holds,
        missedMedicines,
        hasSearch,
        nearby,
      }),
    [lines, schemes, selectedPlan, lang, holds, missedMedicines, hasSearch, nearby]
  );

  const stopAll = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
    }
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
    setMode("idle");
    setCurrentTime(0);
  }, []);

  // Stop playback when the plan script or language changes
  useEffect(() => {
    if (activeSigRef.current && activeSigRef.current !== plan.signature) {
      stopAll();
      setStatusNote(null);
      setDuration(0);
    }
  }, [plan.signature, stopAll]);

  // Cleanup audio object URLs on unmount
  useEffect(() => {
    const cache = audioCacheRef.current;
    return () => {
      abortRef.current?.abort();
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current = null;
      }
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }
      for (const url of cache.values()) {
        URL.revokeObjectURL(url);
      }
      cache.clear();
    };
  }, []);

  const speakWithBrowserFallback = useCallback(
    (text: string, targetLang: VoiceLang) => {
      if (typeof window === "undefined" || !("speechSynthesis" in window)) {
        setMode("idle");
        setStatusNote(
          targetLang === "hi"
            ? "इस डिवाइस पर आवाज़ उपलब्ध नहीं है। नीचे दिए कदम पढ़ें।"
            : "Audio is unavailable on this device. Please read the steps below."
        );
        return;
      }
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      const preferredPrefix = targetLang === "hi" ? "hi" : "en-IN";
      const voices = window.speechSynthesis.getVoices();
      const match =
        voices.find((v) => v.lang.toLowerCase().startsWith(preferredPrefix.toLowerCase())) ||
        voices.find((v) => v.lang.toLowerCase().startsWith(targetLang));
      if (match) u.voice = match;
      u.lang = targetLang === "hi" ? "hi-IN" : "en-IN";
      u.rate = 0.94;
      u.onstart = () => {
        setSource("device");
        setMode("playing");
      };
      u.onend = () => {
        setMode("idle");
      };
      u.onerror = () => {
        setMode("idle");
      };
      setSource("device");
      setMode("playing");
      window.speechSynthesis.speak(u);
    },
    []
  );

  const playBlobUrl = useCallback(
    async (url: string, sig: string) => {
      if (!audioRef.current) {
        audioRef.current = new Audio();
      }
      const audio = audioRef.current;
      audio.onloadedmetadata = () => setDuration(audio.duration || 0);
      audio.ontimeupdate = () => setCurrentTime(audio.currentTime || 0);
      audio.onended = () => {
        setMode("idle");
        setCurrentTime(0);
      };
      audio.onerror = () => {
        setMode("idle");
      };
      if (audio.src !== url) {
        audio.src = url;
      } else {
        audio.currentTime = 0;
      }
      activeSigRef.current = sig;
      setSource("gemini");
      await audio.play();
      setMode("playing");
    },
    []
  );

  const handlePlayOrPause = useCallback(async () => {
    if (!plan.script) return;

    // Pause if currently playing
    if (mode === "playing") {
      if (source === "gemini" && audioRef.current) {
        audioRef.current.pause();
        setMode("paused");
        return;
      }
      stopAll();
      return;
    }

    // Resume paused Gemini audio for the same plan
    if (
      mode === "paused" &&
      source === "gemini" &&
      audioRef.current &&
      activeSigRef.current === plan.signature
    ) {
      try {
        await audioRef.current.play();
        setMode("playing");
        return;
      } catch {
        // Fall through to regenerate
      }
    }

    // Replay from client cache if already generated for this exact plan + lang
    const cachedUrl = audioCacheRef.current.get(plan.signature);
    if (cachedUrl) {
      setStatusNote(null);
      try {
        await playBlobUrl(cachedUrl, plan.signature);
        return;
      } catch {
        // Fall through to fetch fresh audio
      }
    }

    // Fetch fresh Gemini Neural TTS audio
    stopAll();
    setMode("loading");
    setStatusNote(null);
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const res = await fetch("/api/plan/voice", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({ text: plan.script, lang }),
      });

      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }

      const blob = await res.blob();
      if (controller.signal.aborted) return;
      const url = URL.createObjectURL(blob);
      audioCacheRef.current.set(plan.signature, url);
      await playBlobUrl(url, plan.signature);
    } catch (err) {
      if ((err as Error).name === "AbortError") return;
      setStatusNote(
        hi
          ? "AI आवाज़ व्यस्त थी, इसलिए फ़ोन की आवाज़ चलाई जा रही है।"
          : "AI voice was busy, playing with device voice instead."
      );
      activeSigRef.current = plan.signature;
      speakWithBrowserFallback(plan.script, lang);
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
      }
    }
  }, [plan.script, plan.signature, mode, source, lang, hi, playBlobUrl, stopAll, speakWithBrowserFallback]);

  // Support external "Listen" button in top header
  useEffect(() => {
    if (
      typeof externalPlaySignal === "number" &&
      externalPlaySignal > 0 &&
      externalPlaySignal !== lastExternalSignalRef.current
    ) {
      lastExternalSignalRef.current = externalPlaySignal;
      void handlePlayOrPause();
    }
  }, [externalPlaySignal, handlePlayOrPause]);

  if (plan.steps.length === 0) return null;

  const progressPct =
    duration > 0 ? Math.min(100, Math.round((currentTime / duration) * 100)) : 0;

  return (
    <section
      id="ai-voice-guide"
      aria-label={hi ? "AI वॉइस गाइड" : "AI Voice Guide"}
      className="rounded-2xl bg-gradient-to-br from-teal-900 via-teal-800 to-emerald-900 text-white shadow-sm p-4 space-y-3"
    >
      {/* Header row */}
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="text-base leading-none">🎙️</span>
            <h2 className="text-sm font-extrabold tracking-tight">
              {hi ? "AI वॉइस गाइड (सरल प्लान)" : "AI Voice Guide (Simple Plan)"}
            </h2>
            {source === "gemini" && (
              <span className="rounded-full bg-emerald-400/20 border border-emerald-300/40 px-2 py-0.5 text-[10px] font-bold text-emerald-100">
                ✨ Gemini AI
              </span>
            )}
            {source === "device" && (
              <span className="rounded-full bg-white/15 px-2 py-0.5 text-[10px] font-semibold text-teal-100">
                🔊 {hi ? "डिवाइस आवाज़" : "Device Voice"}
              </span>
            )}
          </div>
          <p className="text-[11px] text-teal-100/90 mt-0.5">
            {hi
              ? "कहाँ जाएँ, कौन-सी दवा लें और साथ क्या ले जाएँ — आसान आवाज़ में सुनें।"
              : "Listen to where to go, which medicines to collect, and what to carry."}
          </p>
        </div>

        {/* Inline Hindi / English switcher for voice generation */}
        <div className="inline-flex rounded-full bg-teal-950/60 border border-teal-500/40 p-0.5 text-[11px] font-bold shrink-0">
          <button
            type="button"
            onClick={() => onChangeLang("hi")}
            className={`rounded-full px-2 py-0.5 transition ${
              hi ? "bg-white text-teal-900" : "text-teal-100 hover:text-white"
            }`}
          >
            हिंदी
          </button>
          <button
            type="button"
            onClick={() => onChangeLang("en")}
            className={`rounded-full px-2 py-0.5 transition ${
              !hi ? "bg-white text-teal-900" : "text-teal-100 hover:text-white"
            }`}
          >
            EN
          </button>
        </div>
      </div>

      {/* Main Play / Pause control */}
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => void handlePlayOrPause()}
          disabled={mode === "loading"}
          className="flex-1 rounded-xl bg-white hover:bg-teal-50 active:scale-[0.99] text-teal-950 font-extrabold text-sm py-2.5 px-4 flex items-center justify-center gap-2 shadow-xs transition disabled:opacity-75"
        >
          {mode === "loading" ? (
            <>
              <span className="inline-block h-3.5 w-3.5 rounded-full border-2 border-teal-900 border-t-transparent animate-spin" />
              <span>{hi ? "AI आवाज़ तैयार हो रही है…" : "Generating AI voice…"}</span>
            </>
          ) : mode === "playing" ? (
            <>
              <span>⏸️</span>
              <span>{hi ? "रोकें" : "Pause"}</span>
            </>
          ) : mode === "paused" ? (
            <>
              <span>▶️</span>
              <span>{hi ? "फिर से चलाएँ" : "Resume"}</span>
            </>
          ) : (
            <>
              <span>🔊</span>
              <span>
                {hi ? "आवाज़ में पूरा प्लान सुनें" : "Play Voice Plan"}
              </span>
            </>
          )}
        </button>

        {(mode === "playing" || mode === "paused") && (
          <button
            type="button"
            onClick={stopAll}
            className="rounded-xl bg-teal-950/60 hover:bg-teal-950/80 border border-teal-400/30 px-3 py-2.5 text-xs font-bold text-white"
            aria-label={hi ? "बंद करें" : "Stop"}
          >
            ⏹ {hi ? "बंद" : "Stop"}
          </button>
        )}
      </div>

      {/* Progress bar for Gemini audio */}
      {source === "gemini" && duration > 0 && (
        <div className="space-y-1">
          <div className="h-1.5 w-full rounded-full bg-teal-950/60 overflow-hidden">
            <div
              className="h-full bg-emerald-300 transition-all duration-150"
              style={{ width: `${progressPct}%` }}
            />
          </div>
          <div className="flex justify-between text-[10px] font-semibold text-teal-100/80">
            <span>{formatClock(currentTime)}</span>
            <span>{formatClock(duration)}</span>
          </div>
        </div>
      )}

      {statusNote && (
        <p className="text-[11px] text-amber-200 font-medium">{statusNote}</p>
      )}

      {/* Simple visual step-by-step summary synced with the voice script */}
      <div className="rounded-xl bg-white/10 border border-white/15 p-3 space-y-2">
        <button
          type="button"
          onClick={() => setShowSteps((v) => !v)}
          className="w-full flex items-center justify-between text-[11px] font-bold uppercase tracking-wide text-teal-100"
        >
          <span>
            {hi
              ? `आसान ${plan.steps.length}-कदम गाइड`
              : `Simple ${plan.steps.length}-Step Guide`}
          </span>
          <span>{showSteps ? "▲" : "▼"}</span>
        </button>

        {showSteps && (
          <ol className="space-y-2 pt-1">
            {plan.steps.map((step) => (
              <li
                key={step.id}
                className="flex items-start gap-2 rounded-lg bg-teal-950/35 px-2.5 py-2 text-xs"
              >
                <span className="text-sm leading-none shrink-0 mt-0.5">
                  {step.icon}
                </span>
                <div className="min-w-0">
                  <div className="font-bold text-white leading-snug">
                    {step.heading}
                  </div>
                  <div className="text-[11px] text-teal-100/90 leading-relaxed">
                    {step.body}
                  </div>
                </div>
              </li>
            ))}
          </ol>
        )}
      </div>
    </section>
  );
}
