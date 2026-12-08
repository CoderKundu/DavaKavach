"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import type { LineResult, SchemeCard } from "@/lib/levels";
import { savePlanSession } from "@/lib/plan-session";
import LineDecisionCard from "./LineDecisionCard";
import PrescriptionPickup from "./PrescriptionPickup";
import RequestProgressChecklist from "./RequestProgressChecklist";
import { useLang } from "@/lib/useLang";

interface ESanjeevaniBlock {
  show: boolean;
  title_hi?: string;
  title_en?: string;
  summary_hi?: string;
  summary_en?: string;
  reason_hi?: string;
  reason_en?: string;
  copy_text_hi?: string;
  copy_text_en?: string;
  url: string;
}

interface ReadResponse {
  read_id: string;
  image_check: {
    verdict: string;
    image_kind: string;
    reason: string;
    message_en: string;
    message_hi: string;
  };
  lines: LineResult[];
  strip: {
    brand_text: string | null;
    composition_text: string | null;
    pack_text: string | null;
    expiry_text: string | null;
    batch_text: string | null;
    mrp_text: string | null;
    mrp_value: number | null;
    mrp_fully_visible: boolean;
  } | null;
  schemes: SchemeCard[];
  esanjeevani: ESanjeevaniBlock;
  voice_hi: string;
  meta: {
    provider: string;
    model: string;
    double_read: string;
    crossed_out_skipped?: number;
    tokens_in: number;
    tokens_out: number;
  };
  timing_ms: {
    ai_ms: number;
    db_ms: number;
    total_ms: number;
  };
}

function getOrCreateDeviceId(): string {
  if (typeof window === "undefined") return "ssr";
  const key = "dk_device_id";
  let id = window.localStorage.getItem(key);
  if (!id) {
    id = "dev_" + Math.random().toString(36).slice(2) + Date.now().toString(36);
    window.localStorage.setItem(key, id);
  }
  return id;
}

/**
 * Fast on-device Laplacian variance blur check (0 tokens, <30ms).
 * Measures edge sharpness on the uncovered portion of the prescription.
 */
function computeLaplacianVariance(
  bitmap: ImageBitmap | HTMLImageElement,
  curtainPct: number
): number {
  const sampleW = 320;
  const origW = "width" in bitmap ? bitmap.width : 320;
  const origH = "height" in bitmap ? bitmap.height : 320;
  const scale = Math.min(1, sampleW / Math.max(origW, origH));
  const w = Math.max(32, Math.round(origW * scale));
  const h = Math.max(32, Math.round(origH * scale));

  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d", { willReadFrequently: true });
  if (!ctx) return 100;

  ctx.drawImage(bitmap, 0, 0, w, h);
  const startY = Math.min(h - 4, Math.max(1, Math.round(h * (curtainPct / 100))));
  const imgData = ctx.getImageData(0, 0, w, h).data;

  const gray = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const p = i * 4;
    gray[i] = 0.299 * imgData[p] + 0.587 * imgData[p + 1] + 0.114 * imgData[p + 2];
  }

  let sum = 0;
  let sumSq = 0;
  let count = 0;

  for (let y = startY; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const idx = y * w + x;
      const lap =
        gray[idx - w] +
        gray[idx + w] +
        gray[idx - 1] +
        gray[idx + 1] -
        4 * gray[idx];
      sum += lap;
      sumSq += lap * lap;
      count++;
    }
  }

  if (count === 0) return 100;
  const mean = sum / count;
  return sumSq / count - mean * mean;
}

/**
 * High-res lossless-feel canvas export:
 * - Respects EXIF orientation via createImageBitmap
 * - Keeps up to 2400px on the longest edge (never upscales)
 * - Burns solid #000000 blackout curtain into top curtainPct% pixels
 * - Adaptive JPEG quality: 0.92 -> 0.85 -> 0.80 ONLY if > 3.5 MB
 */
async function renderProtectedHighResBlob(
  file: File,
  curtainPct: number
): Promise<{
  blob: Blob;
  width: number;
  height: number;
  quality: number;
}> {
  let source: ImageBitmap | HTMLImageElement;
  let bitmapToClose: ImageBitmap | null = null;

  try {
    const bm = await createImageBitmap(file, { imageOrientation: "from-image" });
    source = bm;
    bitmapToClose = bm;
  } catch {
    source = await new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      const url = URL.createObjectURL(file);
      img.onload = () => {
        URL.revokeObjectURL(url);
        resolve(img);
      };
      img.onerror = (err) => {
        URL.revokeObjectURL(url);
        reject(err);
      };
      img.src = url;
    });
  }

  try {
    const origW = source.width;
    const origH = source.height;
    const maxEdge = 2400;
    const scale = Math.min(1, maxEdge / Math.max(origW, origH));
    const outW = Math.max(1, Math.round(origW * scale));
    const outH = Math.max(1, Math.round(origH * scale));

    const canvas = document.createElement("canvas");
    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas context unavailable");

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(source, 0, 0, outW, outH);

    // Permanently burn blackout curtain into pixel buffer before upload
    if (curtainPct > 0) {
      const coverH = Math.round((outH * Math.min(60, Math.max(0, curtainPct))) / 100);
      ctx.fillStyle = "#000000";
      ctx.fillRect(0, 0, outW, coverH);
    }

    const MAX_TARGET_BYTES = 3.5 * 1024 * 1024;
    const qualities = [0.92, 0.85, 0.8];
    let finalBlob: Blob | null = null;
    let usedQuality = 0.92;

    for (const q of qualities) {
      usedQuality = q;
      const b = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, "image/jpeg", q)
      );
      if (!b) continue;
      finalBlob = b;
      if (b.size <= MAX_TARGET_BYTES) break;
    }

    if (!finalBlob) throw new Error("Failed to encode JPEG");
    return { blob: finalBlob, width: outW, height: outH, quality: usedQuality };
  } finally {
    if (bitmapToClose) bitmapToClose.close();
  }
}

export default function RxPhotoCapture() {
  const router = useRouter();
  const [lang, setLang] = useLang("hi");
  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [curtainPct, setCurtainPct] = useState<number>(18);
  const [blurWarning, setBlurWarning] = useState<boolean>(false);
  const [uploadStats, setUploadStats] = useState<string | null>(null);

  const [scanning, setScanning] = useState(false);
  const [scanStage, setScanStage] = useState<0 | 1 | 2 | 3>(0);
  const [busyLine, setBusyLine] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [result, setResult] = useState<ReadResponse | null>(null);
  const [copiedSummary, setCopiedSummary] = useState(false);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef(false);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const galleryInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  const handleSelectFile = async (selected: File | null) => {
    if (!selected) return;
    if (previewUrl) URL.revokeObjectURL(previewUrl);

    const url = URL.createObjectURL(selected);
    setFile(selected);
    setPreviewUrl(url);
    setCurtainPct(18);
    setResult(null);
    setErrorMsg(null);
    setUploadStats(null);
    setBlurWarning(false);

    // Quick on-device blur check
    try {
      const bm = await createImageBitmap(selected, {
        imageOrientation: "from-image",
      });
      const variance = computeLaplacianVariance(bm, 18);
      bm.close();
      setBlurWarning(variance < 55);
    } catch {
      setBlurWarning(false);
    }
  };

  const updateCurtainFromClientY = (clientY: number) => {
    const el = containerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.height <= 0) return;
    const pct = ((clientY - rect.top) / rect.height) * 100;
    const clamped = Math.round(Math.min(60, Math.max(0, pct)));
    setCurtainPct(clamped);
  };

  const handlePointerDown = (e: React.PointerEvent) => {
    e.preventDefault();
    draggingRef.current = true;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    updateCurtainFromClientY(e.clientY);
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    if (!draggingRef.current) return;
    updateCurtainFromClientY(e.clientY);
  };

  const handlePointerUp = () => {
    draggingRef.current = false;
  };

  const handleScan = async () => {
    if (!file || scanning) return;
    setScanning(true);
    setScanStage(1);
    setErrorMsg(null);
    setResult(null);

    let stageTimer: ReturnType<typeof setTimeout> | null = null;
    try {
      const { blob, width, height, quality } = await renderProtectedHighResBlob(
        file,
        curtainPct
      );
      setUploadStats(
        `${width}×${height}px · ${(blob.size / 1024).toFixed(0)} KB · q=${quality}`
      );
      setScanStage(2);
      stageTimer = setTimeout(() => setScanStage(3), 4200);

      const form = new FormData();
      form.append("image", blob, "prescription.jpg");
      form.append("device_id", getOrCreateDeviceId());
      form.append("lang", lang);

      const res = await fetch("/api/read", {
        method: "POST",
        body: form,
      });

      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(
          lang === "hi"
            ? data?.error?.message_hi || "पर्चा पढ़ने में समस्या आई।"
            : data?.error?.message_en || "Could not read prescription."
        );
        return;
      }

      setResult(data as ReadResponse);
    } catch {
      setErrorMsg(
        lang === "hi"
          ? "नेटवर्क समस्या। कृपया दोबारा प्रयास करें।"
          : "Network error. Please try again."
      );
    } finally {
      if (stageTimer) clearTimeout(stageTimer);
      setScanning(false);
      setScanStage(0);
    }
  };

  const handleReset = () => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setFile(null);
    setPreviewUrl(null);
    setResult(null);
    setErrorMsg(null);
    setBlurWarning(false);
    setUploadStats(null);
  };

  const speakText = (text: string) => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = "hi-IN";
    u.rate = 0.95;
    window.speechSynthesis.speak(u);
  };

  const handleResolvePick = async (
    lineNo: number,
    ticket: string,
    pick: { icon?: string; choice_index?: number; unsure?: boolean }
  ) => {
    if (!result) return;
    setBusyLine(true);
    setErrorMsg(null);
    try {
      const res = await fetch("/api/lines/resolve", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ticket,
          device_id: getOrCreateDeviceId(),
          pick,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(
          lang === "hi"
            ? data?.error?.message_hi || "अपडेट करने में समस्या आई।"
            : data?.error?.message_en || "Could not resolve selection."
        );
        return;
      }

      setResult((prev) => {
        if (!prev) return prev;
        const updatedLines = prev.lines.map((l) =>
          l.line_no === lineNo ? (data.line as LineResult) : l
        );
        const mergedSchemes = [...prev.schemes, ...(data.schemes || [])];
        const seen = new Set<string>();
        const dedupedSchemes = mergedSchemes.filter((s) => {
          if (seen.has(s.scheme)) return false;
          seen.add(s.scheme);
          return true;
        });
        return {
          ...prev,
          lines: updatedLines,
          schemes: dedupedSchemes,
          esanjeevani: data.esanjeevani?.show
            ? (data.esanjeevani as ESanjeevaniBlock)
            : prev.esanjeevani,
          voice_hi: updatedLines.map((l) => l.voice_hi).join(" "),
        };
      });
    } catch {
      setErrorMsg(
        lang === "hi"
          ? "नेटवर्क समस्या। कृपया दोबारा प्रयास करें।"
          : "Network error. Please try again."
      );
    } finally {
      setBusyLine(false);
    }
  };

  const handleEditSearch = async (lineNo: number, newQuery: string) => {
    if (!result) return;
    setBusyLine(true);
    setErrorMsg(null);
    try {
      const res = await fetch("/api/search", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          q: newQuery,
          line_no: lineNo,
          device_id: getOrCreateDeviceId(),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(
          lang === "hi"
            ? data?.error?.message_hi || "खोजने में समस्या आई।"
            : data?.error?.message_en || "Search failed."
        );
        return;
      }
      setResult((prev) => {
        if (!prev) return prev;
        const updatedLines = prev.lines.map((l) =>
          l.line_no === lineNo ? (data.line as LineResult) : l
        );
        const mergedSchemes = [...prev.schemes, ...(data.schemes || [])];
        const seen = new Set<string>();
        const dedupedSchemes = mergedSchemes.filter((s) => {
          if (seen.has(s.scheme)) return false;
          seen.add(s.scheme);
          return true;
        });
        return {
          ...prev,
          lines: updatedLines,
          schemes: dedupedSchemes,
          esanjeevani: data.esanjeevani?.show
            ? (data.esanjeevani as ESanjeevaniBlock)
            : prev.esanjeevani,
          voice_hi: updatedLines.map((l) => l.voice_hi).join(" "),
        };
      });
    } catch {
      setErrorMsg(
        lang === "hi"
          ? "नेटवर्क समस्या। कृपया दोबारा प्रयास करें।"
          : "Network error. Please try again."
      );
    } finally {
      setBusyLine(false);
    }
  };

  const handleCopyESanjeevani = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedSummary(true);
      setTimeout(() => setCopiedSummary(false), 2000);
    } catch {
      // ignore
    }
  };

  return (
    <div className="w-full max-w-md bg-white rounded-3xl border border-slate-200 shadow-sm p-5 space-y-4">
      {/* Header + language toggle */}
      <div className="flex items-start justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-slate-900">
            {lang === "hi" ? "पर्चा या दवा स्कैन करें" : "Scan Prescription / Strip"}
          </h1>
          <p className="text-xs text-slate-500">
            {lang === "hi"
              ? "मरीज़ का नाम यहीं फ़ोन पर काले पर्दे से ढकें"
              : "Cover patient name with blackout curtain before upload"}
          </p>
        </div>
        <div className="flex rounded-full bg-slate-100 p-0.5 text-xs font-semibold shrink-0">
          <button
            type="button"
            onClick={() => setLang("hi")}
            className={`px-2.5 py-1 rounded-full ${
              lang === "hi" ? "bg-teal-700 text-white" : "text-slate-600"
            }`}
          >
            हिंदी
          </button>
          <button
            type="button"
            onClick={() => setLang("en")}
            className={`px-2.5 py-1 rounded-full ${
              lang === "en" ? "bg-teal-700 text-white" : "text-slate-600"
            }`}
          >
            EN
          </button>
        </div>
      </div>

      {/* Hidden file inputs */}
      <input
        ref={cameraInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        onChange={(e) => handleSelectFile(e.target.files?.[0] || null)}
      />
      <input
        ref={galleryInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp,image/*"
        className="hidden"
        onChange={(e) => handleSelectFile(e.target.files?.[0] || null)}
      />

      {/* Step 1: Picker when no image selected */}
      {!previewUrl && (
        <div className="space-y-3 pt-1">
          <button
            type="button"
            onClick={() => cameraInputRef.current?.click()}
            className="w-full rounded-2xl bg-teal-700 text-white py-4 px-4 font-semibold flex items-center justify-center gap-2 shadow-xs active:scale-[0.99]"
          >
            <span className="text-xl">📷</span>
            <span>
              {lang === "hi" ? "कैमरे से पर्चा खींचें" : "Take Prescription Photo"}
            </span>
          </button>

          <button
            type="button"
            onClick={() => galleryInputRef.current?.click()}
            className="w-full rounded-2xl bg-slate-100 text-slate-800 py-3 px-4 text-sm font-semibold flex items-center justify-center gap-2 hover:bg-slate-200/70"
          >
            <span>🖼️</span>
            <span>
              {lang === "hi" ? "गैलरी से फोटो चुनें" : "Upload from Gallery"}
            </span>
          </button>

          <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-3 py-2 text-[11px] text-emerald-900">
            🔒{" "}
            {lang === "hi"
              ? "जीरो-PII सुरक्षा: अपलोड से पहले आप काला पर्दा खींचकर मरीज़ का नाम मिटा सकते हैं। फोटो सर्वर पर सेव नहीं होती।"
              : "Zero-PII privacy: drag the blackout curtain to permanently erase patient details before upload. Photos are never saved."}
          </div>
        </div>
      )}

      {/* Step 2: Interactive High-Res Preview + Draggable Blackout Curtain */}
      {previewUrl && (
        <div className="space-y-3">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-slate-700">
              🔒{" "}
              {lang === "hi"
                ? `काला पर्दा: ऊपर से ${curtainPct}% ढका`
                : `Blackout curtain: top ${curtainPct}% covered`}
            </span>
            <button
              type="button"
              onClick={handleReset}
              disabled={scanning}
              className="text-teal-700 font-semibold hover:underline disabled:opacity-50"
            >
              {lang === "hi" ? "दूसरी फोटो" : "Change photo"}
            </button>
          </div>

          <div
            ref={containerRef}
            className="relative w-full overflow-hidden rounded-2xl border border-slate-300 bg-slate-900 select-none touch-none"
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={previewUrl}
              alt="Prescription preview"
              className="w-full max-h-[420px] object-contain block mx-auto"
              draggable={false}
            />

            {/* Solid Blackout Curtain */}
            <div
              style={{ height: `${curtainPct}%` }}
              className="absolute top-0 left-0 right-0 bg-black flex flex-col items-center justify-center transition-[height] duration-75"
            >
              {curtainPct >= 8 && (
                <span className="text-[11px] font-semibold text-white/90 px-2 text-center">
                  🔒{" "}
                  {lang === "hi"
                    ? "मरीज़ का नाम ढका गया (अपलोड नहीं होगा)"
                    : "Patient info blacked out (erased before upload)"}
                </span>
              )}

              {/* Draggable bottom handle */}
              <div
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerUp}
                onPointerCancel={handlePointerUp}
                className="absolute -bottom-3.5 left-1/2 -translate-x-1/2 cursor-ns-resize bg-amber-400 text-slate-950 text-[11px] font-bold px-3 py-1 rounded-full shadow-md border border-amber-500 whitespace-nowrap"
              >
                ↕{" "}
                {lang === "hi"
                  ? "खींचकर नाम ढकें"
                  : "Drag to cover name"}
              </div>
            </div>
          </div>

          {/* Accessible slider fallback for one-handed thumb adjustment */}
          <div className="flex items-center gap-3 px-1">
            <span className="text-[11px] text-slate-500 shrink-0">0%</span>
            <input
              type="range"
              min={0}
              max={60}
              value={curtainPct}
              onChange={(e) => setCurtainPct(Number(e.target.value))}
              aria-label="Blackout curtain percentage"
              className="w-full accent-teal-700"
            />
            <span className="text-[11px] text-slate-500 shrink-0">60%</span>
          </div>

          {/* On-device blur check warning (0 tokens) */}
          {blurWarning && (
            <div className="rounded-xl bg-amber-50 border border-amber-300 px-3 py-2 text-xs text-amber-950 flex items-start justify-between gap-2">
              <span>
                ⚠️{" "}
                {lang === "hi"
                  ? "फोटो थोड़ी धुंधली लग रही है। बेहतर परिणाम के लिए रोशनी में दोबारा लें, या फिर भी आगे बढ़ें।"
                  : "Photo looks slightly blurry. Retake in bright light for best accuracy, or scan anyway."}
              </span>
              <button
                type="button"
                onClick={() => cameraInputRef.current?.click()}
                className="shrink-0 font-bold text-amber-900 underline"
              >
                {lang === "hi" ? "दोबारा लें" : "Retake"}
              </button>
            </div>
          )}

          {/* Submit scan button */}
          <button
            type="button"
            onClick={handleScan}
            disabled={scanning}
            className="w-full rounded-2xl bg-teal-700 text-white py-3.5 px-4 font-semibold shadow-xs active:scale-[0.99] disabled:opacity-60 flex items-center justify-center gap-2"
          >
            {scanning ? (
              <>
                <span className="inline-block h-4 w-4 rounded-full border-2 border-white border-t-transparent animate-spin" />
                <span>
                  {lang === "hi"
                    ? "पर्चा पढ़ा जा रहा है..."
                    : "Reading prescription..."}
                </span>
              </>
            ) : (
              <span>
                ✨{" "}
                {lang === "hi"
                  ? "पर्चा पढ़ें और सस्ती दवा खोजें"
                  : "Scan Prescription & Find Options"}
              </span>
            )}
          </button>

          {scanning && (
            <RequestProgressChecklist
              title={
                lang === "hi"
                  ? "पर्चा जाँच प्रगति"
                  : "Prescription Scan Progress"
              }
              steps={[
                {
                  id: "pii",
                  label:
                    lang === "hi"
                      ? "मरीज़ का नाम फ़ोन पर ही मिटाया गया (Zero-PII)"
                      : "Erasing patient info on-device (Zero-PII)",
                  status: scanStage > 1 ? "done" : "in_progress",
                },
                {
                  id: "ai",
                  label:
                    lang === "hi"
                      ? "लिखावट की दो बार स्वतंत्र जाँच (AI Double-Read)"
                      : "Double-reading handwriting (2 parallel AI reads)",
                  status:
                    scanStage > 2
                      ? "done"
                      : scanStage === 2
                      ? "in_progress"
                      : "pending",
                },
                {
                  id: "db",
                  label:
                    lang === "hi"
                      ? "सरकारी डेटाबेस, सुरक्षा लॉक और सस्ते दाम जाँच रहे हैं"
                      : "Matching Neon DB safety locks & L1/L2/L3 prices",
                  status: scanStage === 3 ? "in_progress" : "pending",
                },
              ]}
            />
          )}
        </div>
      )}

      {/* Error banner */}
      {errorMsg && (
        <div className="rounded-2xl bg-rose-50 border border-rose-200 px-3.5 py-2.5 text-xs text-rose-800">
          {errorMsg}
        </div>
      )}

      {/* Results */}
      {result && (
        <div className="space-y-3 pt-1">
          {/* Image check failed verdict (blurry/dark/not_medical/selfie) */}
          {result.image_check.verdict !== "ok" ? (
            <div className="rounded-2xl bg-amber-50 border border-amber-300 p-4 space-y-2">
              <div className="text-sm font-bold text-amber-950">
                {lang === "hi"
                  ? result.image_check.message_hi
                  : result.image_check.message_en}
              </div>
              <button
                type="button"
                onClick={() => cameraInputRef.current?.click()}
                className="rounded-xl bg-amber-700 text-white px-3.5 py-2 text-xs font-semibold"
              >
                📷 {lang === "hi" ? "दोबारा फोटो लें" : "Retake Photo"}
              </button>
            </div>
          ) : (
            <>
              {/* Summary header + Hindi speech button */}
              <div className="rounded-2xl bg-teal-50/70 border border-teal-200 p-3 flex items-center justify-between gap-2">
                <div>
                  <div className="text-[11px] font-bold uppercase tracking-wide text-teal-800">
                    {lang === "hi"
                      ? `${result.lines.length} दवाएँ मिलीं`
                      : `${result.lines.length} medicine(s) detected`}
                  </div>
                  <div className="text-[11px] text-slate-600">
                    {result.meta.double_read === "agreed"
                      ? lang === "hi"
                        ? "✓ दोनों रीडिंग मेल खाईं"
                        : "✓ Double-read verified"
                      : lang === "hi"
                      ? "⚠️ कुछ लाइनों पर पुष्टि ज़रूरी है"
                      : "⚠️ Verification needed on unclear lines"}
                  </div>
                </div>
                {result.voice_hi && (
                  <button
                    type="button"
                    onClick={() => speakText(result.voice_hi)}
                    className="rounded-full bg-white border border-teal-200 px-3 py-1 text-xs font-semibold text-teal-800 hover:bg-teal-50 shrink-0"
                  >
                    🔊 {lang === "hi" ? "सुनें" : "Listen"}
                  </button>
                )}
              </div>

              {/* Strip MRP info if scanned a strip/box */}
              {result.strip &&
                (result.strip.mrp_text || result.strip.expiry_text) && (
                  <div className="rounded-xl bg-slate-50 border border-slate-200 px-3 py-2 text-xs text-slate-700 space-y-0.5">
                    <div className="font-semibold text-slate-900">
                      💊 {lang === "hi" ? "दवा के पत्ते का विवरण" : "Strip / Pack Details"}
                    </div>
                    {result.strip.mrp_text && (
                      <div>
                        MRP: <span className="font-medium">{result.strip.mrp_text}</span>
                      </div>
                    )}
                    {result.strip.expiry_text && (
                      <div>
                        Expiry: <span className="font-medium">{result.strip.expiry_text}</span>
                      </div>
                    )}
                  </div>
                )}

              {/* Medicine Line Cards */}
              {result.lines.map((line) => (
                <LineDecisionCard
                  key={`${result.read_id}-${line.line_no}`}
                  line={line}
                  lang={lang}
                  busy={busyLine}
                  onResolvePick={handleResolvePick}
                  onEditSearch={handleEditSearch}
                  onSpeak={speakText}
                />
              ))}

              <PrescriptionPickup key={result.read_id} lines={result.lines} lang={lang} />

              {/* Gate: Require all pending medicine choices before proceeding to /plan */}
              {result.lines.length > 0 &&
                (() => {
                  const pendingCount = result.lines.filter(
                    (l) =>
                      l.status === "confirm_by_symptom" ||
                      l.status === "ambiguous"
                  ).length;
                  const matchedCount = result.lines.filter(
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
                            ? `${result.lines.length} में से ${matchedCount} दवाओं की पहचान हुई`
                            : `${matchedCount} of ${result.lines.length} medicines matched`}
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            savePlanSession({
                              read_id: result.read_id,
                              source: "scan",
                              lines: result.lines,
                              schemes: result.schemes,
                              esanjeevani: result.esanjeevani.show
                                ? {
                                    show: true,
                                    title_en:
                                      result.esanjeevani.title_en ||
                                      "Free Govt Doctor Consult (e-Sanjeevani)",
                                    title_hi:
                                      result.esanjeevani.title_hi ||
                                      "निःशुल्क सरकारी डॉक्टर सलाह (e-Sanjeevani)",
                                    summary_en:
                                      result.esanjeevani.summary_en ||
                                      result.esanjeevani.copy_text_en ||
                                      result.esanjeevani.reason_en ||
                                      "",
                                    summary_hi:
                                      result.esanjeevani.summary_hi ||
                                      result.esanjeevani.copy_text_hi ||
                                      result.esanjeevani.reason_hi ||
                                      "",
                                    url: result.esanjeevani.url,
                                  }
                                : null,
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

              {/* e-Sanjeevani handoff */}
              {result.esanjeevani.show && (
                <div className="rounded-2xl bg-amber-50 border border-amber-300 p-3.5 space-y-2">
                  <div className="text-xs font-bold text-amber-950">
                    🩺{" "}
                    {lang === "hi"
                      ? "निःशुल्क सरकारी डॉक्टर सलाह (e-Sanjeevani)"
                      : "Free Govt Doctor Consult (e-Sanjeevani)"}
                  </div>
                  <p className="text-xs text-amber-900">
                    {lang === "hi"
                      ? result.esanjeevani.summary_hi || result.esanjeevani.reason_hi
                      : result.esanjeevani.summary_en || result.esanjeevani.reason_en}
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        handleCopyESanjeevani(
                          (lang === "hi"
                            ? result.esanjeevani.summary_hi || result.esanjeevani.copy_text_hi
                            : result.esanjeevani.summary_en || result.esanjeevani.copy_text_en) || ""
                        )
                      }
                      className="rounded-xl bg-white border border-amber-300 px-3 py-1.5 text-xs font-semibold text-amber-950"
                    >
                      {copiedSummary
                        ? lang === "hi"
                          ? "✓ कॉपी हो गया"
                          : "✓ Copied"
                        : lang === "hi"
                        ? "📋 सारांश कॉपी करें"
                        : "📋 Copy Summary"}
                    </button>
                    <a
                      href={result.esanjeevani.url}
                      target="_blank"
                      rel="noreferrer"
                      className="rounded-xl bg-amber-700 text-white px-3 py-1.5 text-xs font-semibold"
                    >
                      {lang === "hi" ? "e-Sanjeevani खोलें →" : "Open e-Sanjeevani →"}
                    </a>
                  </div>
                </div>
              )}
            </>
          )}

          {/* Meta footer */}
          <div className="flex flex-wrap items-center justify-between gap-1 text-[10px] font-mono text-slate-400 px-1 pt-1">
            <span>
              {result.meta.provider}/{result.meta.model} · {result.meta.double_read}
            </span>
            <span>
              AI {result.timing_ms.ai_ms}ms · DB {result.timing_ms.db_ms}ms
              {uploadStats ? ` · ${uploadStats}` : ""}
            </span>
          </div>
        </div>
      )}
    </div>
  );
}
