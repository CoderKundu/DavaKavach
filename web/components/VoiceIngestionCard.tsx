"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import type { LineResult, SchemeCard } from "@/lib/levels";
import { savePlanSession } from "@/lib/plan-session";
import type { ESanjeevaniCard } from "@/lib/rules";
import LineDecisionCard from "./LineDecisionCard";
import PrescriptionPickup from "./PrescriptionPickup";
import RequestProgressChecklist from "./RequestProgressChecklist";
import { useLang } from "@/lib/useLang";

type InputMode = "server" | "browser";

interface QuotaStatus {
  day: string;
  tier: "free" | "paid";
  provider: "gemini" | "openai";
  model: string;
  mock_mode: boolean;
  keys_configured?: { gemini: boolean; openai: boolean };
  limits: {
    max_seconds: number;
    max_bytes: number;
    max_rpm: number;
    max_rpm_per_device: number;
    max_rpd: number;
    max_output_tokens: number;
  };
  usage: {
    rpm_used: number;
    rpd_used: number;
    rpd_remaining: number;
    tokens_in_today: number;
    tokens_out_today: number;
    cache_entries: number;
  };
}

interface VoiceSessionResult {
  read_id: string;
  transcript: string;
  language_detected: string;
  needs_repeat: boolean;
  symptom_only?: boolean;
  lines: LineResult[];
  schemes: SchemeCard[];
  esanjeevani: ESanjeevaniCard;
  voice_hi: string;
  meta: {
    tier: string;
    provider: string;
    model: string;
    cached: boolean;
    latency_ms: number;
    tokens_in: number;
    tokens_out: number;
  };
}

interface ApiErrorPayload {
  error?: {
    code?: string;
    message_en?: string;
    message_hi?: string;
    retry_after_s?: number | null;
  };
}

function getDeviceId(): string {
  if (typeof window === "undefined") return "ssr";
  const key = "dk_device_id";
  let id = window.localStorage.getItem(key);
  if (!id) {
    id =
      typeof crypto !== "undefined" && "randomUUID" in crypto
        ? crypto.randomUUID()
        : `dev_${Math.random().toString(36).slice(2, 12)}`;
    window.localStorage.setItem(key, id);
  }
  return id;
}

function pickMobileAudioMime(): string {
  if (typeof MediaRecorder === "undefined") return "audio/webm";
  const candidates = [
    "audio/webm;codecs=opus",
    "audio/mp4;codecs=mp4a.40.2",
    "audio/mp4",
    "audio/ogg;codecs=opus",
    "audio/webm",
  ];
  for (const c of candidates) {
    if (MediaRecorder.isTypeSupported(c)) return c;
  }
  return "";
}

function dedupeSchemes(all: SchemeCard[]): SchemeCard[] {
  const seen = new Set<string>();
  return all.filter((s) => {
    if (seen.has(s.scheme)) return false;
    seen.add(s.scheme);
    return true;
  });
}

export default function VoiceIngestionCard() {
  const router = useRouter();
  const [lang, setLang] = useLang("hi");
  const [mode, setMode] = useState<InputMode>("server");
  const [status, setStatus] = useState<QuotaStatus | null>(null);
  const [recording, setRecording] = useState(false);
  const [busy, setBusy] = useState(false);
  const [progressKind, setProgressKind] = useState<"voice" | "text">("text");
  const [progressStage, setProgressStage] = useState<0 | 1 | 2 | 3>(0);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [session, setSession] = useState<VoiceSessionResult | null>(null);
  const [typedQuery, setTypedQuery] = useState("");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [retryCountdown, setRetryCountdown] = useState<number>(0);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const startTimeRef = useRef<number>(0);
  const recognitionRef = useRef<{ stop: () => void } | null>(null);

  const maxSeconds = status?.limits.max_seconds ?? 12;

  const refreshStatus = useCallback(async () => {
    try {
      const res = await fetch("/api/voice/status", { cache: "no-store" });
      if (res.ok) setStatus(await res.json());
    } catch {
      // ignore transient error
    }
  }, []);

  useEffect(() => {
    refreshStatus();
  }, [refreshStatus]);

  useEffect(() => {
    if (retryCountdown <= 0) return;
    const t = setTimeout(
      () => setRetryCountdown((c) => Math.max(0, c - 1)),
      1000
    );
    return () => clearTimeout(t);
  }, [retryCountdown]);

  const cleanupRecording = useCallback(() => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    recorderRef.current = null;
    setRecording(false);
  }, []);

  useEffect(() => {
    return () => {
      cleanupRecording();
      recognitionRef.current?.stop();
    };
  }, [cleanupRecording]);

  const speakHindi = useCallback((text: string) => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = "hi-IN";
    u.rate = 0.95;
    window.speechSynthesis.speak(u);
  }, []);

  const ingestBilingualText = useCallback(
    async (
      rawText: string,
      overrideProvider?: string,
      overrideModel?: string
    ) => {
      setBusy(true);
      setProgressKind("text");
      setProgressStage(1);
      setErrorMsg(null);
      const t2 = window.setTimeout(() => setProgressStage(2), 350);
      try {
        const res = await fetch("/api/text/ingest", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            text: rawText,
            lang,
            device_id: getDeviceId(),
          }),
        });
        setProgressStage(3);
        const payload = (await res.json()) as VoiceSessionResult &
          ApiErrorPayload;
        if (!res.ok) {
          setErrorMsg(
            lang === "hi"
              ? payload.error?.message_hi || "दवा खोजने में दिक्कत आई।"
              : payload.error?.message_en || "Could not look up medicine."
          );
          return;
        }
        if (overrideProvider && payload.meta) {
          payload.meta.provider = overrideProvider;
        }
        if (overrideModel && payload.meta) {
          payload.meta.model = overrideModel;
        }
        setSession(payload);
      } catch {
        setErrorMsg(
          lang === "hi"
            ? "दवा खोजने में दिक्कत आई। कृपया दोबारा प्रयास करें।"
            : "Could not look up medicine. Please try again."
        );
      } finally {
        window.clearTimeout(t2);
        setBusy(false);
        setProgressStage(0);
      }
    },
    [lang]
  );

  const uploadAudio = useCallback(
    async (blob: Blob, durationMs: number) => {
      setBusy(true);
      setProgressKind("voice");
      setProgressStage(1);
      setErrorMsg(null);
      const t2 = window.setTimeout(() => setProgressStage(2), 450);
      try {
        const fd = new FormData();
        const ext = blob.type.includes("mp4") ? "m4a" : "webm";
        fd.append("audio", blob, `voice.${ext}`);
        fd.append("lang", lang);
        fd.append("device_id", getDeviceId());
        fd.append("duration_ms", String(Math.round(durationMs)));

        const res = await fetch("/api/voice/stt", {
          method: "POST",
          body: fd,
        });

        setProgressStage(3);
        const payload = (await res.json()) as VoiceSessionResult &
          ApiErrorPayload;

        if (!res.ok) {
          const err = payload.error;
          setErrorMsg(
            lang === "hi"
              ? err?.message_hi || "आवाज़ समझने में दिक्कत आई।"
              : err?.message_en || "Could not transcribe audio."
          );
          if (err?.retry_after_s) setRetryCountdown(err.retry_after_s);
          await refreshStatus();
          return;
        }

        setSession(payload);
        await refreshStatus();
      } catch {
        setErrorMsg(
          lang === "hi"
            ? "नेटवर्क कनेक्शन जाँचें और दोबारा प्रयास करें।"
            : "Network error. Please check your connection and try again."
        );
      } finally {
        window.clearTimeout(t2);
        setBusy(false);
        setProgressStage(0);
      }
    },
    [lang, refreshStatus]
  );

  const handleResolvePick = useCallback(
    async (
      lineNo: number,
      ticket: string,
      pick: { icon?: string; choice_index?: number; unsure?: boolean }
    ) => {
      setBusy(true);
      setErrorMsg(null);
      try {
        const res = await fetch("/api/lines/resolve", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ticket, device_id: getDeviceId(), pick }),
        });
        const data = (await res.json()) as {
          line?: LineResult;
          schemes?: SchemeCard[];
          esanjeevani?: ESanjeevaniCard;
        } & ApiErrorPayload;

        if (!res.ok || !data.line) {
          setErrorMsg(
            lang === "hi"
              ? data.error?.message_hi || "पुष्टि नहीं हो पाई।"
              : data.error?.message_en || "Could not resolve selection."
          );
          return;
        }

        setSession((prev) => {
          if (!prev) return prev;
          const nextLines = prev.lines.map((l) =>
            l.line_no === lineNo ? data.line! : l
          );
          const nextSchemes = dedupeSchemes([
            ...prev.schemes,
            ...(data.schemes || []),
          ]);
          const nextEs = data.esanjeevani?.show
            ? data.esanjeevani
            : prev.esanjeevani;
          return {
            ...prev,
            lines: nextLines,
            schemes: nextSchemes,
            esanjeevani: nextEs,
            voice_hi: nextLines.map((l) => l.voice_hi).join(" "),
          };
        });
      } finally {
        setBusy(false);
      }
    },
    [lang]
  );

  const handleEditSearch = useCallback(
    async (lineNo: number, newQuery: string) => {
      setBusy(true);
      setErrorMsg(null);
      try {
        const res = await fetch("/api/search", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            q: newQuery,
            line_no: lineNo,
            device_id: getDeviceId(),
          }),
        });
        const data = (await res.json()) as {
          line?: LineResult;
          schemes?: SchemeCard[];
          esanjeevani?: ESanjeevaniCard;
        } & ApiErrorPayload;

        if (!res.ok || !data.line) {
          setErrorMsg(
            lang === "hi"
              ? data.error?.message_hi || "खोज विफल रही।"
              : data.error?.message_en || "Search failed."
          );
          return;
        }

        setSession((prev) => {
          if (!prev) return prev;
          const nextLines = prev.lines.map((l) =>
            l.line_no === lineNo ? data.line! : l
          );
          const nextSchemes = dedupeSchemes([
            ...prev.schemes,
            ...(data.schemes || []),
          ]);
          const nextEs = data.esanjeevani?.show
            ? data.esanjeevani
            : prev.esanjeevani;
          return {
            ...prev,
            lines: nextLines,
            schemes: nextSchemes,
            esanjeevani: nextEs,
            voice_hi: nextLines.map((l) => l.voice_hi).join(" "),
          };
        });
      } finally {
        setBusy(false);
      }
    },
    [lang]
  );

  const stopRecording = useCallback(() => {
    if (mode === "browser") {
      recognitionRef.current?.stop();
      setRecording(false);
      return;
    }
    const rec = recorderRef.current;
    if (rec && rec.state !== "inactive") rec.stop();
  }, [mode]);

  const startBrowserSpeech = useCallback(() => {
    setErrorMsg(null);
    const w = window as unknown as {
      SpeechRecognition?: new () => {
        lang: string;
        interimResults: boolean;
        maxAlternatives: number;
        onresult: (e: {
          results: ArrayLike<ArrayLike<{ transcript: string }>>;
        }) => void;
        onerror: () => void;
        onend: () => void;
        start: () => void;
        stop: () => void;
      };
      webkitSpeechRecognition?: new () => {
        lang: string;
        interimResults: boolean;
        maxAlternatives: number;
        onresult: (e: {
          results: ArrayLike<ArrayLike<{ transcript: string }>>;
        }) => void;
        onerror: () => void;
        onend: () => void;
        start: () => void;
        stop: () => void;
      };
    };

    const SR = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!SR) {
      setErrorMsg(
        lang === "hi"
          ? "यह ब्राउज़र लोकल माइक सपोर्ट नहीं करता। AI वॉइस चुनें।"
          : "Browser Speech is not supported here. Switch to AI Voice."
      );
      return;
    }

    const rec = new SR();
    rec.lang = lang === "hi" ? "hi-IN" : "en-IN";
    rec.interimResults = false;
    rec.maxAlternatives = 1;

    rec.onresult = (event) => {
      const text = (event.results?.[0]?.[0]?.transcript || "").trim();
      if (!text) return;
      void ingestBilingualText(text, "browser-speech", rec.lang);
    };

    rec.onerror = () => {
      setErrorMsg(
        lang === "hi"
          ? "माइक की अनुमति दें या AI वॉइस का उपयोग करें।"
          : "Mic permission denied or speech failed. Try AI Voice."
      );
      setRecording(false);
    };

    rec.onend = () => setRecording(false);
    recognitionRef.current = rec;
    setRecording(true);
    rec.start();
  }, [ingestBilingualText, lang]);

  const startServerRecording = useCallback(async () => {
    setErrorMsg(null);
    if (
      typeof navigator === "undefined" ||
      !navigator.mediaDevices?.getUserMedia ||
      typeof MediaRecorder === "undefined"
    ) {
      setErrorMsg(
        lang === "hi"
          ? "इस ब्राउज़र में रिकॉर्डिंग उपलब्ध नहीं है। HTTPS पर खोलें।"
          : "Audio recording is unavailable here. Open over HTTPS on mobile."
      );
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      streamRef.current = stream;

      const mime = pickMobileAudioMime();
      const options: MediaRecorderOptions = { audioBitsPerSecond: 24_000 };
      if (mime) options.mimeType = mime;

      const rec = new MediaRecorder(stream, options);
      recorderRef.current = rec;
      chunksRef.current = [];
      startTimeRef.current = performance.now();
      setElapsedMs(0);

      rec.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunksRef.current.push(ev.data);
      };

      rec.onstop = () => {
        const dur = performance.now() - startTimeRef.current;
        const blob = new Blob(chunksRef.current, {
          type: rec.mimeType || mime || "audio/webm",
        });
        cleanupRecording();
        if (dur < 400 || blob.size < 400) {
          setErrorMsg(
            lang === "hi"
              ? "बहुत छोटा ऑडियो। कम से कम 1 सेकंड बोलें।"
              : "Recording too short. Speak for at least 1 second."
          );
          return;
        }
        void uploadAudio(blob, dur);
      };

      rec.start();
      setRecording(true);

      timerRef.current = setInterval(() => {
        const ms = performance.now() - startTimeRef.current;
        setElapsedMs(ms);
        if (ms >= maxSeconds * 1000 && rec.state !== "inactive") rec.stop();
      }, 100);
    } catch {
      cleanupRecording();
      setErrorMsg(
        lang === "hi"
          ? "माइक की अनुमति नहीं मिली। ब्राउज़र सेटिंग में माइक चालू करें।"
          : "Microphone permission denied. Please allow mic access."
      );
    }
  }, [cleanupRecording, lang, maxSeconds, uploadAudio]);

  const toggleMic = () => {
    if (busy) return;
    if (recording) {
      stopRecording();
      return;
    }
    if (mode === "browser") startBrowserSpeech();
    else void startServerRecording();
  };

  const handleManualSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = typedQuery.trim();
    if (!clean || busy) return;
    void ingestBilingualText(clean);
  };

  const remainingSec = Math.max(0, Math.ceil(maxSeconds - elapsedMs / 1000));

  return (
    <div className="w-full max-w-md mx-auto space-y-4">
      {/* Main Voice Capture Card */}
      <div className="bg-white rounded-3xl shadow-sm border border-slate-200 p-5 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h1 className="text-lg font-bold text-slate-900">
              {lang === "hi" ? "दवा बोलकर खोजें" : "Voice Medicine Input"}
            </h1>
            <p className="text-xs text-slate-500">
              {lang === "hi"
                ? "एक साथ 1 से 5 दवाओं के नाम बोलें"
                : "Speak 1 to 5 medicines in Hindi, Hinglish, or English"}
            </p>
          </div>
          <div className="inline-flex rounded-full bg-slate-100 p-1 text-xs font-medium">
            <button
              type="button"
              onClick={() => setLang("hi")}
              className={`px-3 py-1 rounded-full transition ${
                lang === "hi"
                  ? "bg-teal-700 text-white shadow-xs"
                  : "text-slate-600"
              }`}
            >
              हिंदी
            </button>
            <button
              type="button"
              onClick={() => setLang("en")}
              className={`px-3 py-1 rounded-full transition ${
                lang === "en"
                  ? "bg-teal-700 text-white shadow-xs"
                  : "text-slate-600"
              }`}
            >
              EN
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2 bg-slate-50 p-1.5 rounded-2xl border border-slate-200/80 text-xs">
          <button
            type="button"
            onClick={() => setMode("server")}
            className={`py-2 px-3 rounded-xl font-semibold transition ${
              mode === "server"
                ? "bg-white text-teal-800 shadow-xs border border-teal-200"
                : "text-slate-600"
            }`}
          >
            {lang === "hi" ? "AI वॉइस (सटीक)" : "AI Voice (Indic)"}
          </button>
          <button
            type="button"
            onClick={() => setMode("browser")}
            className={`py-2 px-3 rounded-xl font-semibold transition ${
              mode === "browser"
                ? "bg-white text-teal-800 shadow-xs border border-teal-200"
                : "text-slate-600"
            }`}
          >
            {lang === "hi" ? "ब्राउज़र माइक (0 टोकन)" : "Browser Mic (0 tokens)"}
          </button>
        </div>

        {status && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-slate-50 px-3.5 py-2 text-[11px] text-slate-600 border border-slate-200/70">
            <div className="flex items-center gap-1.5">
              <span
                className={`inline-block h-2 w-2 rounded-full ${
                  status.tier === "paid" ? "bg-emerald-500" : "bg-amber-500"
                }`}
              />
              <span className="font-semibold uppercase text-slate-800">
                {status.mock_mode ? "MOCK (0 TOKENS)" : `${status.tier} tier`}
              </span>
              <span>· {status.model}</span>
            </div>
            <div className="font-mono text-slate-700">
              {status.usage.rpd_used}/{status.limits.max_rpd} · {status.limits.max_rpm} RPM · ≤
              {status.limits.max_seconds}s
            </div>
          </div>
        )}

        <div className="flex flex-col items-center py-2 space-y-2.5">
          <button
            type="button"
            onClick={toggleMic}
            disabled={busy || retryCountdown > 0}
            aria-label={recording ? "Stop recording" : "Start recording"}
            className={`h-24 w-24 rounded-full flex items-center justify-center text-white font-semibold shadow-lg transition active:scale-95 disabled:opacity-50 ${
              recording
                ? "bg-rose-600 ring-8 ring-rose-100 animate-pulse"
                : "bg-teal-700 hover:bg-teal-800 ring-8 ring-teal-50"
            }`}
          >
            <span className="text-3xl">{recording ? "⏹" : "🎤"}</span>
          </button>

          <p className="text-xs text-center font-medium text-slate-600 min-h-[1.5rem]">
            {recording
              ? mode === "server"
                ? lang === "hi"
                  ? `सुन रहे हैं... (${remainingSec}s बाकी) — रोकने के लिए टैप करें`
                  : `Listening... (${remainingSec}s left) — tap to stop`
                : lang === "hi"
                  ? "सुन रहे हैं... रोकने के लिए टैप करें"
                  : "Listening... tap to stop"
              : busy
                ? lang === "hi"
                  ? "आवाज़ समझकर डेटाबेस में जाँच रहे हैं..."
                  : "Transcribing & checking Neon database..."
                : retryCountdown > 0
                  ? lang === "hi"
                    ? `${retryCountdown} सेकंड बाद दोबारा प्रयास करें`
                    : `Cooldown: retry in ${retryCountdown}s`
                  : lang === "hi"
                    ? 'उदाहरण: "मुझे Pan D और Paracetamol की गोली चाहिए"'
                    : 'Try: "Pan D and Paracetamol"'}
          </p>
        </div>

        {/* Typed fallback (0 AI tokens, direct Neon lookup) */}
        <form onSubmit={handleManualSubmit} className="flex items-center gap-2 pt-1">
          <input
            type="text"
            value={typedQuery}
            onChange={(e) => setTypedQuery(e.target.value)}
            placeholder={
              lang === "hi"
                ? "या दवा का नाम लिखें (जैसे Pan D, Paracetamol)"
                : "Or type medicine names (e.g. Pan D, Paracetamol)"
            }
            className="flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-teal-500"
          />
          <button
            type="submit"
            disabled={busy || !typedQuery.trim()}
            className="rounded-xl bg-slate-900 text-white px-3.5 py-2 text-xs font-semibold disabled:opacity-40"
          >
            {lang === "hi" ? "खोजें" : "Go"}
          </button>
        </form>

        {errorMsg && (
          <div className="rounded-2xl bg-rose-50 border border-rose-200 px-4 py-3 text-xs text-rose-800 space-y-1.5">
            <p className="font-medium">{errorMsg}</p>
            {mode === "server" && (
              <button
                type="button"
                onClick={() => {
                  setMode("browser");
                  setErrorMsg(null);
                }}
                className="underline font-semibold text-rose-900"
              >
                {lang === "hi"
                  ? "ब्राउज़र माइक (0 टोकन) आज़माएँ →"
                  : "Switch to Browser Mic (0 tokens) →"}
              </button>
            )}
          </div>
        )}
      </div>

      {/* Live Step-by-Step Progress Checklist while processing voice or text */}
      {busy && progressStage > 0 && (
        <RequestProgressChecklist
          title={
            progressKind === "voice"
              ? lang === "hi"
                ? "आपकी आवाज़ समझकर दवाएँ खोजी जा रही हैं"
                : "Processing your voice request"
              : lang === "hi"
                ? "आपकी दवाओं की जाँच हो रही है"
                : "Checking your medicines"
          }
          steps={
            progressKind === "voice"
              ? [
                  {
                    id: "audio",
                    label:
                      lang === "hi"
                        ? "आवाज़ सुरक्षित रूप से प्राप्त हुई"
                        : "Voice audio captured (24 kbps)",
                    status: progressStage > 1 ? "done" : "in_progress",
                  },
                  {
                    id: "stt",
                    label:
                      lang === "hi"
                        ? "हिंदी/अंग्रेज़ी बोली से दवाओं के नाम निकालना"
                        : "Transcribing speech & extracting medicine names",
                    status:
                      progressStage > 2
                        ? "done"
                        : progressStage === 2
                          ? "in_progress"
                          : "pending",
                  },
                  {
                    id: "match",
                    label:
                      lang === "hi"
                        ? "मुफ़्त सरकारी दवा, जन औषधि, सुरक्षा लॉक और 2 प्लान बनाना"
                        : "Checking L1 Govt Free, L2 Jan Aushadhi, safety locks & 2 plans",
                    status: progressStage >= 3 ? "in_progress" : "pending",
                  },
                ]
              : [
                  {
                    id: "norm",
                    label:
                      lang === "hi"
                        ? "हिंदी/अंग्रेज़ी दवा के नाम समझना"
                        : "Normalizing Hindi/Hinglish/English medicine names",
                    status: progressStage > 1 ? "done" : "in_progress",
                  },
                  {
                    id: "match",
                    label:
                      lang === "hi"
                        ? "सरकारी मुफ़्त सूची (L1), जन औषधि (L2) और सुरक्षा लॉक जाँचना"
                        : "Checking UP Govt Free (L1), Jan Aushadhi (L2) & safety locks",
                    status:
                      progressStage > 2
                        ? "done"
                        : progressStage === 2
                          ? "in_progress"
                          : "pending",
                  },
                  {
                    id: "plans",
                    label:
                      lang === "hi"
                        ? "सबसे सस्ता और पक्का प्लान तैयार करना"
                        : "Building Cheapest & Confirmed Pickup plans",
                    status: progressStage >= 3 ? "in_progress" : "pending",
                  },
                ]
          }
        />
      )}

      {/* Transcript + Live Resolved Medicine Cards */}
      {session && (
        <div className="space-y-3">
          {/* Transcript bar */}
          <div className="rounded-2xl bg-slate-900 text-white px-4 py-3 space-y-1.5">
            <div className="flex items-center justify-between gap-2 text-[11px] text-slate-300">
              <span>
                {lang === "hi" ? "सुना गया" : "Heard"} ({session.language_detected})
              </span>
              <button
                type="button"
                onClick={() => speakHindi(session.voice_hi)}
                className="rounded-full bg-white/15 hover:bg-white/25 px-2.5 py-0.5 text-[11px] font-semibold text-white"
              >
                🔊 {lang === "hi" ? "पूरा सुनें" : "Play all"}
              </button>
            </div>
            <p className="text-sm font-semibold">
              {session.transcript || (lang === "hi" ? "आवाज़ साफ़ नहीं थी" : "Unclear audio")}
            </p>
            <div className="flex items-center justify-between text-[10px] font-mono text-slate-400">
              <span>
                {session.meta.provider}/{session.meta.model}
                {session.meta.cached ? " (CACHED)" : ""}
              </span>
              <span>
                {session.meta.latency_ms}ms · in:{session.meta.tokens_in} out:
                {session.meta.tokens_out}
              </span>
            </div>
          </div>

          {/* Empty / symptom-only guidance */}
          {session.lines.length === 0 && (
            <div className="rounded-2xl bg-amber-50 border border-amber-200 p-4 text-xs text-amber-950 space-y-1">
              <div className="font-bold">
                {session.symptom_only
                  ? lang === "hi"
                    ? "🩺 हम लक्षणों के आधार पर दवा का सुझाव नहीं देते"
                    : "🩺 We do not prescribe medicines for symptoms"
                  : lang === "hi"
                    ? "कोई दवा का नाम नहीं मिला"
                    : "No medicine name detected"}
              </div>
              <p>
                {session.symptom_only
                  ? lang === "hi"
                    ? "कृपया डॉक्टर की पर्ची या दवा का नाम लिखें, या नीचे ई-संजीवनी पर मुफ़्त सरकारी डॉक्टर से सलाह लें।"
                    : "Please enter a prescribed medicine name above, or consult a free government doctor on e-Sanjeevani below."
                  : lang === "hi"
                    ? "कोई दवा का नाम नहीं सुनाई दिया। कृपया दोबारा बोलें या ऊपर बॉक्स में नाम लिखें।"
                    : "No medicine name detected. Please speak again or type the name above."}
              </p>
            </div>
          )}

          {/* Individual Decision Cards */}
          {session.lines.map((ln) => (
            <LineDecisionCard
              key={`${session.read_id}-${ln.line_no}`}
              line={ln}
              lang={lang}
              busy={busy}
              onResolvePick={handleResolvePick}
              onEditSearch={handleEditSearch}
              onSpeak={speakHindi}
            />
          ))}

          <PrescriptionPickup key={session.read_id} lines={session.lines} lang={lang} />

          {/* Gate: Require all pending medicine choices before proceeding to /plan */}
          {session.lines.length > 0 &&
            (() => {
              const pendingCount = session.lines.filter(
                (l) =>
                  l.status === "confirm_by_symptom" || l.status === "ambiguous"
              ).length;
              const matchedCount = session.lines.filter(
                (l) => l.status === "matched"
              ).length;

              if (pendingCount > 0) {
                return (
                  <div className="rounded-2xl bg-amber-50 border-2 border-amber-300 p-4 text-xs text-amber-950 space-y-1">
                    <div className="font-bold">
                      ⏳{" "}
                      {lang === "hi"
                        ? `${pendingCount} दवा की पुष्टि अभी बाकी है`
                        : `${pendingCount} medicine${pendingCount > 1 ? "s" : ""} still need confirmation`}
                    </div>
                    <p className="text-amber-900">
                      {lang === "hi"
                        ? "ऊपर सभी दवाओं के सही विकल्प चुनें — उसके बाद आपका बचत प्लान और टोकन पेज खुलेगा।"
                        : "Select the options for every medicine above to unlock your Savings Plan and Hold Token page."}
                    </p>
                  </div>
                );
              }

              if (matchedCount > 0) {
                return (
                  <div className="rounded-2xl bg-teal-50 border-2 border-teal-700 p-4 space-y-2.5">
                    <div className="text-xs font-bold text-teal-950">
                      ✅{" "}
                      {lang === "hi"
                        ? `${session.lines.length} में से ${matchedCount} दवाओं की पहचान हुई`
                        : `${matchedCount} of ${session.lines.length} medicines matched`}
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        savePlanSession({
                          read_id: session.read_id,
                          source: "voice",
                          lines: session.lines,
                          schemes: session.schemes,
                          esanjeevani: session.esanjeevani,
                          savedAt: Date.now(),
                        });
                        router.push("/plan");
                      }}
                      className="w-full rounded-xl bg-teal-700 hover:bg-teal-800 text-white py-3.5 px-4 text-sm font-extrabold shadow-sm active:scale-[0.99]"
                    >
                      {lang === "hi"
                        ? "बचत प्लान देखें →"
                        : "View savings plan →"}
                    </button>
                  </div>
                );
              }
              return null;
            })()}

          {/* e-Sanjeevani Free Tele-Consult Card (shown for locked/banned/unsure/not_found) */}
          {session.esanjeevani.show && (
            <div className="rounded-2xl bg-sky-50 border border-sky-200 p-4 space-y-2 text-xs text-sky-950">
              <div className="font-bold text-sm">
                🩺{" "}
                {lang === "hi"
                  ? session.esanjeevani.title_hi
                  : session.esanjeevani.title_en}
              </div>
              <p className="bg-white rounded-xl p-2.5 border border-sky-200/80 text-[11px] text-slate-800">
                {lang === "hi"
                  ? session.esanjeevani.summary_hi
                  : session.esanjeevani.summary_en}
              </p>
              <div className="flex items-center gap-2">
                <a
                  href={session.esanjeevani.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="rounded-xl bg-sky-700 text-white px-3.5 py-2 font-semibold text-xs"
                >
                  {lang === "hi" ? "ई-संजीवनी खोलें ↗" : "Open e-Sanjeevani ↗"}
                </a>
                <button
                  type="button"
                  onClick={() =>
                    navigator.clipboard?.writeText(
                      lang === "hi"
                        ? session.esanjeevani.summary_hi
                        : session.esanjeevani.summary_en
                    )
                  }
                  className="rounded-xl bg-white border border-sky-300 px-3 py-2 font-semibold text-xs text-sky-900"
                >
                  {lang === "hi" ? "सारांश कॉपी करें" : "Copy summary"}
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
