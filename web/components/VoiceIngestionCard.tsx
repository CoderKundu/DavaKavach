"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import type { LineResult, SchemeCard } from "@/lib/levels";
import { savePlanSession } from "@/lib/plan-session";
import type { ESanjeevaniCard } from "@/lib/rules";
import {
  ArrowRight,
  Clock,
  Copy,
  ExternalLink,
  Mic,
  Search,
  Square,
  Stethoscope,
  Volume2,
} from "lucide-react";
import LineDecisionCard from "./LineDecisionCard";
import RequestProgressChecklist from "./RequestProgressChecklist";
import { useLang } from "@/lib/useLang";
import {
  BottomBar,
  Button,
  ButtonLink,
  Card,
  Content,
  IconTile,
  Notice,
  OrDivider,
  cx,
} from "@/components/ui";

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
  const [lang] = useLang("hi");
  const [copied, setCopied] = useState(false);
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

  const hi = lang === "hi";
  const pendingCount = session
    ? session.lines.filter((l) => l.status === "confirm_by_symptom" || l.status === "ambiguous").length
    : 0;
  const matchedCount = session ? session.lines.filter((l) => l.status === "matched").length : 0;
  const showPlanBar = !!session && session.lines.length > 0 && pendingCount === 0 && matchedCount > 0;

  const statusLine = recording
    ? mode === "server"
      ? hi
        ? `सुन रहे हैं… ${remainingSec} सेकंड बाकी`
        : `Listening… ${remainingSec}s left`
      : hi
        ? "सुन रहे हैं…"
        : "Listening…"
    : busy
      ? hi
        ? "आवाज़ समझकर दवा खोज रहे हैं…"
        : "Understanding and finding your medicine…"
      : retryCountdown > 0
        ? hi
          ? `${retryCountdown} सेकंड बाद फिर बोलें`
          : `Try again in ${retryCountdown}s`
        : hi
          ? "जैसे: “मुझे Pan D और Paracetamol चाहिए”"
          : "For example: “Pan D and Paracetamol”";

  const copyText = (text: string) => {
    void navigator.clipboard?.writeText(text).then(
      () => {
        setCopied(true);
        window.setTimeout(() => setCopied(false), 2000);
      },
      () => undefined
    );
  };

  return (
    <Content bottomBar={showPlanBar}>
      {/* Speak: the main action */}
      <section className="flex flex-col items-center px-2 pt-2 text-center" aria-labelledby="voice-h">
        <h2 id="voice-h" className="text-2xl font-extrabold leading-tight text-ink-900">
          {hi ? "दवा का नाम बोलें" : "Say the medicine name"}
        </h2>
        <p className="mt-1 text-ink-600">
          {hi ? "एक बार में 1 से 5 दवाएँ, हिंदी या अंग्रेज़ी में" : "1 to 5 medicines at a time, in Hindi or English"}
        </p>

        <div className="relative my-7">
          {recording && (
            <span className="absolute inset-0 animate-ping rounded-full bg-danger-200 opacity-70" aria-hidden="true" />
          )}
          <button
            type="button"
            onClick={toggleMic}
            disabled={busy || retryCountdown > 0}
            aria-pressed={recording}
            aria-label={recording ? (hi ? "रिकॉर्डिंग रोकें" : "Stop recording") : hi ? "बोलना शुरू करें" : "Start speaking"}
            className={cx(
              "relative grid h-32 w-32 place-items-center rounded-full text-white shadow-raised transition active:scale-95 disabled:opacity-50",
              recording
                ? "bg-danger-700 ring-8 ring-danger-100"
                : "bg-brand-700 ring-8 ring-brand-100 hover:bg-brand-800"
            )}
          >
            {recording ? (
              <Square size={44} fill="currentColor" aria-hidden="true" />
            ) : (
              <Mic size={52} aria-hidden="true" />
            )}
          </button>
        </div>

        <div className="text-xl font-bold text-ink-900" aria-hidden="true">
          {recording ? (hi ? "रोकें" : "Stop") : hi ? "बोलें" : "Speak"}
        </div>

        {recording && mode === "server" && (
          <div className="mt-3 h-2 w-48 overflow-hidden rounded-full bg-line" aria-hidden="true">
            <div
              className="h-full rounded-full bg-danger-700 transition-[width] duration-100"
              style={{ width: `${Math.min(100, (elapsedMs / (maxSeconds * 1000)) * 100)}%` }}
            />
          </div>
        )}

        <p aria-live="polite" className="mt-2 min-h-12 text-[15px] font-medium text-ink-600">
          {statusLine}
        </p>
      </section>

      {/* Type: the secondary path */}
      <OrDivider lang={lang} />
      <form onSubmit={handleManualSubmit} className="space-y-2">
        <label htmlFor="voice-typed" className="block px-1 text-[15px] font-semibold text-ink-700">
          {hi ? "दवा का नाम लिखें" : "Type the medicine name"}
        </label>
        <div className="flex gap-2">
          <input
            id="voice-typed"
            type="text"
            value={typedQuery}
            onChange={(e) => setTypedQuery(e.target.value)}
            placeholder={hi ? "जैसे Pan D, Paracetamol" : "e.g. Pan D, Paracetamol"}
            className="min-h-12 min-w-0 flex-1 rounded-control border-2 border-line-strong bg-white px-3.5 text-[17px] text-ink-900 placeholder:text-ink-500 focus:border-brand-600 focus:outline-none"
          />
          <Button type="submit" icon={Search} disabled={busy || !typedQuery.trim()}>
            {hi ? "खोजें" : "Find"}
          </Button>
        </div>
      </form>

      {errorMsg && (
        <Notice
          tone="danger"
          action={
            mode === "server" && (
              <Button
                variant="danger-outline"
                size="sm"
                icon={Mic}
                onClick={() => {
                  setMode("browser");
                  setErrorMsg(null);
                }}
              >
                {hi ? "फ़ोन की आवाज़ पहचान आज़माएँ" : "Try the phone's own voice typing"}
              </Button>
            )
          }
        >
          {errorMsg}
        </Notice>
      )}

      {/* Live progress while we work */}
      {busy && progressStage > 0 && (
        <RequestProgressChecklist
          title={
            progressKind === "voice"
              ? hi
                ? "आपकी आवाज़ से दवा खोज रहे हैं"
                : "Finding medicines from your voice"
              : hi
                ? "आपकी दवाओं की जाँच हो रही है"
                : "Checking your medicines"
          }
          steps={
            progressKind === "voice"
              ? [
                  {
                    id: "audio",
                    label: hi ? "आवाज़ मिल गई" : "Got your voice",
                    status: progressStage > 1 ? "done" : "in_progress",
                  },
                  {
                    id: "stt",
                    label: hi ? "दवा के नाम समझ रहे हैं" : "Understanding the medicine names",
                    status: progressStage > 2 ? "done" : progressStage === 2 ? "in_progress" : "pending",
                  },
                  {
                    id: "match",
                    label: hi
                      ? "मुफ़्त सरकारी दवा, जन औषधि और सुरक्षा जाँच"
                      : "Checking free government medicine, Jan Aushadhi and safety",
                    status: progressStage >= 3 ? "in_progress" : "pending",
                  },
                ]
              : [
                  {
                    id: "norm",
                    label: hi ? "दवा के नाम समझ रहे हैं" : "Understanding the medicine names",
                    status: progressStage > 1 ? "done" : "in_progress",
                  },
                  {
                    id: "match",
                    label: hi
                      ? "मुफ़्त सरकारी दवा, जन औषधि और सुरक्षा जाँच"
                      : "Checking free government medicine, Jan Aushadhi and safety",
                    status: progressStage > 2 ? "done" : progressStage === 2 ? "in_progress" : "pending",
                  },
                  {
                    id: "plans",
                    label: hi ? "सबसे सस्ता रास्ता बना रहे हैं" : "Building your cheapest plan",
                    status: progressStage >= 3 ? "in_progress" : "pending",
                  },
                ]
          }
        />
      )}

      {/* Results */}
      {session && (
        <div className="space-y-4 pt-1">
          <Card tone="brand">
            <div className="flex items-start gap-3">
              <div className="min-w-0 flex-1">
                <div className="text-[15px] font-semibold text-brand-800">{hi ? "हमने सुना" : "We heard"}</div>
                <p className="mt-0.5 text-lg font-bold leading-snug text-ink-900">
                  {session.transcript || (hi ? "आवाज़ साफ़ नहीं थी" : "The audio was not clear")}
                </p>
              </div>
              {session.voice_hi && (
                <button
                  type="button"
                  onClick={() => speakHindi(session.voice_hi)}
                  className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-full border border-brand-200 bg-white px-3.5 text-[15px] font-bold text-brand-800 hover:bg-brand-50"
                >
                  <Volume2 size={18} aria-hidden="true" />
                  {hi ? "सब सुनें" : "Hear all"}
                </button>
              )}
            </div>
          </Card>

          {session.lines.length === 0 && (
            <Notice
              tone="warn"
              icon={session.symptom_only ? Stethoscope : undefined}
              title={
                session.symptom_only
                  ? hi
                    ? "हम लक्षण सुनकर दवा नहीं बताते"
                    : "We do not suggest medicines for symptoms"
                  : hi
                    ? "कोई दवा का नाम नहीं मिला"
                    : "No medicine name found"
              }
            >
              {session.symptom_only
                ? hi
                  ? "डॉक्टर की लिखी दवा का नाम बोलें या लिखें, या नीचे सरकारी डॉक्टर से मुफ़्त सलाह लें।"
                  : "Say or type a prescribed medicine name, or ask a free government doctor below."
                : hi
                  ? "कृपया फिर से बोलें या ऊपर नाम लिखें।"
                  : "Please speak again or type the name above."}
            </Notice>
          )}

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

          {session.lines.length > 0 && pendingCount > 0 && (
            <Notice
              tone="warn"
              icon={Clock}
              title={
                hi
                  ? `${pendingCount} दवा की पुष्टि बाकी है`
                  : `${pendingCount} medicine${pendingCount > 1 ? "s" : ""} still to confirm`
              }
            >
              {hi
                ? "ऊपर हर दवा का सही विकल्प चुनें। फिर आपका बचत प्लान खुलेगा।"
                : "Pick the right option for each medicine above. Then your savings plan opens."}
            </Notice>
          )}

          {/* Free government doctor (shown for locked / unsure / not found) */}
          {session.esanjeevani.show && (
            <Card tone="brand" className="space-y-3">
              <div className="flex items-start gap-3">
                <IconTile icon={Stethoscope} tone="brand" />
                <div className="min-w-0 flex-1 font-bold leading-snug text-ink-900">
                  {hi ? session.esanjeevani.title_hi : session.esanjeevani.title_en}
                </div>
              </div>
              <p className="rounded-2xl border border-brand-100 bg-white p-3 text-[15px] leading-snug text-ink-700">
                {hi ? session.esanjeevani.summary_hi : session.esanjeevani.summary_en}
              </p>
              <div className="flex flex-wrap gap-2">
                <ButtonLink href={session.esanjeevani.url} external icon={ExternalLink} className="flex-1">
                  {hi ? "ई-संजीवनी खोलें" : "Open e-Sanjeevani"}
                </ButtonLink>
                <Button
                  variant="secondary"
                  icon={Copy}
                  onClick={() =>
                    copyText(hi ? session.esanjeevani.summary_hi : session.esanjeevani.summary_en)
                  }
                >
                  {copied ? (hi ? "कॉपी हो गया" : "Copied") : hi ? "कॉपी करें" : "Copy"}
                </Button>
              </div>
            </Card>
          )}
        </div>
      )}

      {/* Voice recognition choice (kept for when the main one fails) */}
      <div className="space-y-2 pt-2">
        <div className="px-1 text-[15px] font-semibold text-ink-600" id="voice-mode-label">
          {hi ? "आवाज़ पहचानने का तरीका" : "How we recognise your voice"}
        </div>
        <div role="group" aria-labelledby="voice-mode-label" className="grid grid-cols-2 gap-1 rounded-2xl bg-ink-900/[0.06] p-1">
          {(
            [
              ["server", hi ? "सबसे सटीक" : "Most accurate"],
              ["browser", hi ? "फ़ोन से" : "Phone's own"],
            ] as const
          ).map(([m, label]) => (
            <button
              key={m}
              type="button"
              aria-pressed={mode === m}
              onClick={() => setMode(m)}
              className={cx(
                "min-h-11 rounded-xl px-3 text-[15px] font-bold transition",
                mode === m ? "bg-white text-brand-800 shadow-card" : "text-ink-600 hover:text-ink-900"
              )}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <p className="px-1 text-center text-[15px] text-ink-500">
        {hi ? "आपकी आवाज़ सेव नहीं होती।" : "Your voice is never saved."}
      </p>

      {/* Technical details for the team, folded away */}
      {(status || session) && (
        <details className="rounded-2xl border border-line bg-white px-4 text-[13px] text-ink-500">
          <summary className="flex min-h-11 items-center font-semibold">
            {hi ? "तकनीकी जानकारी" : "Technical details"}
          </summary>
          <div className="space-y-1 pb-3 font-mono">
            {status && (
              <div>
                {status.mock_mode ? "MOCK (0 tokens)" : `${status.tier} tier`} · {status.model} ·{" "}
                {status.usage.rpd_used}/{status.limits.max_rpd} · {status.limits.max_rpm} RPM · ≤
                {status.limits.max_seconds}s
              </div>
            )}
            {session && (
              <div>
                {session.language_detected} · {session.meta.provider}/{session.meta.model}
                {session.meta.cached ? " (cached)" : ""} · {session.meta.latency_ms}ms · in:
                {session.meta.tokens_in} out:{session.meta.tokens_out}
              </div>
            )}
          </div>
        </details>
      )}

      {/* The one main action once medicines are found */}
      {showPlanBar && session && (
        <BottomBar>
          <div className="text-center text-[15px] font-semibold text-ink-700" aria-live="polite">
            {hi
              ? `${session.lines.length} में से ${matchedCount} दवाएँ मिलीं`
              : `${matchedCount} of ${session.lines.length} medicines found`}
          </div>
          <Button
            size="lg"
            full
            iconRight={ArrowRight}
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
          >
            {hi ? "बचत प्लान देखें" : "See savings plan"}
          </Button>
        </BottomBar>
      )}
    </Content>
  );
}
