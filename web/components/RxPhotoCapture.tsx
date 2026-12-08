"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import type { LineResult, SchemeCard } from "@/lib/levels";
import { savePlanSession } from "@/lib/plan-session";
import LineDecisionCard from "./LineDecisionCard";
import RequestProgressChecklist from "./RequestProgressChecklist";
import { useLang } from "@/lib/useLang";
import { Camera, ClipboardCopy, Check, ChevronRight, EyeOff, Images, RefreshCw, ScanLine, Stethoscope } from "lucide-react";
import { BottomBar, Button, ButtonLink, Card, Content, IconTile, ListenButton, Notice } from "./ui";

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

  const hi = lang === "hi";
  const pendingCount = result ? result.lines.filter((l) => l.status === "confirm_by_symptom" || l.status === "ambiguous").length : 0;
  const matchedCount = result ? result.lines.filter((l) => l.status === "matched").length : 0;
  const goToPlan = () => {
    if (!result) return;
    savePlanSession({
      read_id: result.read_id,
      source: "scan",
      lines: result.lines,
      schemes: result.schemes,
      esanjeevani: result.esanjeevani.show
        ? {
            show: true,
            title_en: result.esanjeevani.title_en || "Free Govt Doctor Consult (e-Sanjeevani)",
            title_hi: result.esanjeevani.title_hi || "निःशुल्क सरकारी डॉक्टर सलाह (e-Sanjeevani)",
            summary_en: result.esanjeevani.summary_en || result.esanjeevani.copy_text_en || result.esanjeevani.reason_en || "",
            summary_hi: result.esanjeevani.summary_hi || result.esanjeevani.copy_text_hi || result.esanjeevani.reason_hi || "",
            url: result.esanjeevani.url,
          }
        : null,
      savedAt: Date.now(),
    });
    router.push("/plan");
  };
  const showPlanBar = !!result && result.image_check.verdict === "ok" && pendingCount === 0 && matchedCount > 0;

  return (
    <Content bottomBar={!!previewUrl}>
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

      {!previewUrl && (
        <>
          <section className="space-y-2 px-1 pt-1">
            <h2 className="text-2xl font-extrabold leading-tight text-ink-900">
              {hi ? "पर्ची की साफ़ फ़ोटो लें" : "Take a clear photo"}
            </h2>
            <p className="text-ink-600">
              {hi ? "पूरी पर्ची या दवा का पत्ता फ़्रेम में रखें। रोशनी में फ़ोटो लें।" : "Fit the whole prescription or strip in the frame, in good light."}
            </p>
          </section>
          <button
            type="button"
            onClick={() => cameraInputRef.current?.click()}
            className="flex w-full flex-col items-center gap-3 rounded-card bg-brand-700 px-6 py-10 text-white shadow-raised transition hover:bg-brand-800 active:scale-[0.99]"
          >
            <IconTile icon={Camera} tone="inverse" size="lg" />
            <span className="text-xl font-extrabold">{hi ? "कैमरा खोलें" : "Open camera"}</span>
          </button>
          <Button variant="secondary" size="lg" full icon={Images} onClick={() => galleryInputRef.current?.click()}>
            {hi ? "फ़ोन से फ़ोटो चुनें" : "Choose from phone"}
          </Button>
          <Notice tone="free" icon={EyeOff}>
            {hi
              ? "अगले कदम में आप काली पट्टी से मरीज़ का नाम ढक सकते हैं। फ़ोटो कहीं सेव नहीं होती।"
              : "Next, you can cover the patient's name with a black strip. The photo is never saved."}
          </Notice>
        </>
      )}

      {previewUrl && (
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2 px-1">
            <span className="flex items-center gap-2 text-[15px] font-semibold text-ink-700">
              <EyeOff size={18} aria-hidden="true" />
              {hi ? "नाम ढकने के लिए पट्टी नीचे खींचें" : "Drag the strip down to hide the name"}
            </span>
            <Button variant="ghost" size="sm" icon={RefreshCw} onClick={handleReset} disabled={scanning} className="-mr-2">
              {hi ? "दूसरी" : "Change"}
            </Button>
          </div>

          <div
            ref={containerRef}
            className="relative w-full touch-none select-none overflow-hidden rounded-card border border-line bg-ink-900"
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={previewUrl}
              alt={hi ? "पर्ची की फ़ोटो" : "Prescription photo"}
              className="mx-auto block max-h-[440px] w-full object-contain"
              draggable={false}
            />
            <div
              style={{ height: `${curtainPct}%` }}
              className="absolute left-0 right-0 top-0 flex flex-col items-center justify-center bg-black transition-[height] duration-75"
            >
              {curtainPct >= 8 && (
                <span className="px-2 text-center text-sm font-semibold text-white/90">
                  {hi ? "यह हिस्सा भेजा नहीं जाएगा" : "This part is not sent"}
                </span>
              )}
              <div
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerUp}
                onPointerCancel={handlePointerUp}
                className="absolute -bottom-5 left-1/2 flex min-h-10 -translate-x-1/2 cursor-ns-resize items-center gap-1 whitespace-nowrap rounded-full border-2 border-white bg-saffron-400 px-4 text-sm font-bold text-ink-900 shadow-raised"
              >
                ↕ {hi ? "खींचें" : "Drag"}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-3 px-1 pt-2">
            <span className="text-sm text-ink-500">0%</span>
            <input
              type="range"
              min={0}
              max={60}
              value={curtainPct}
              onChange={(e) => setCurtainPct(Number(e.target.value))}
              aria-label={hi ? "काली पट्टी कितनी ढके" : "How much the black strip covers"}
              className="h-11 w-full accent-brand-700"
            />
            <span className="text-sm text-ink-500">60%</span>
          </div>

          {blurWarning && (
            <Notice
              tone="warn"
              title={hi ? "फ़ोटो धुंधली लग रही है" : "Photo looks blurry"}
              action={
                <Button variant="secondary" size="sm" icon={Camera} onClick={() => cameraInputRef.current?.click()}>
                  {hi ? "दोबारा लें" : "Retake"}
                </Button>
              }
            >
              {hi ? "रोशनी में दोबारा लें, या फिर भी आगे बढ़ें।" : "Retake in good light, or continue anyway."}
            </Notice>
          )}

          {scanning && (
            <RequestProgressChecklist
              title={hi ? "पर्ची पढ़ रहे हैं…" : "Reading your prescription…"}
              steps={[
                { id: "pii", label: hi ? "नाम फ़ोन पर ही मिटाया" : "Name erased on your phone", status: scanStage > 1 ? "done" : "in_progress" },
                { id: "ai", label: hi ? "लिखावट दो बार पढ़ी जा रही है" : "Reading the handwriting twice", status: scanStage > 2 ? "done" : scanStage === 2 ? "in_progress" : "pending" },
                { id: "db", label: hi ? "सुरक्षा और सस्ते दाम जाँच रहे हैं" : "Checking safety and lower prices", status: scanStage === 3 ? "in_progress" : "pending" },
              ]}
            />
          )}
        </div>
      )}

      {errorMsg && <Notice tone="danger">{errorMsg}</Notice>}

      {result && (
        <div className="space-y-4 pt-1">
          {result.image_check.verdict !== "ok" ? (
            <Notice
              tone="warn"
              title={hi ? result.image_check.message_hi : result.image_check.message_en}
              action={
                <Button icon={Camera} onClick={() => cameraInputRef.current?.click()}>
                  {hi ? "दोबारा फ़ोटो लें" : "Retake photo"}
                </Button>
              }
            />
          ) : (
            <>
              <Card tone="brand" className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <IconTile icon={ScanLine} tone="brand" size="sm" className="bg-white" />
                  <div>
                    <div className="text-lg font-extrabold text-brand-900">
                      {hi ? `${result.lines.length} दवाएँ मिलीं` : `${result.lines.length} medicine(s) found`}
                    </div>
                    <div className="text-[15px] text-brand-800">
                      {result.meta.double_read === "agreed"
                        ? hi ? "दोनों बार एक जैसा पढ़ा गया" : "Read the same way twice"
                        : hi ? "कुछ दवाओं पर आपकी पुष्टि चाहिए" : "Some medicines need your check"}
                    </div>
                  </div>
                </div>
                {result.voice_hi && <ListenButton text={result.voice_hi} lang="hi" variant="pill" label={{ hi: "सुनें", en: "Listen" }} />}
              </Card>

              {result.strip && (result.strip.mrp_text || result.strip.expiry_text) && (
                <Card className="space-y-1 text-[15px] text-ink-700">
                  <div className="font-bold text-ink-900">{hi ? "दवा के पत्ते पर लिखा" : "On the strip"}</div>
                  {result.strip.mrp_text && <div>{hi ? "दाम (MRP)" : "MRP"}: <span className="font-semibold">{result.strip.mrp_text}</span></div>}
                  {result.strip.expiry_text && <div>{hi ? "एक्सपायरी" : "Expiry"}: <span className="font-semibold">{result.strip.expiry_text}</span></div>}
                </Card>
              )}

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

              {pendingCount > 0 && (
                <Notice tone="warn" title={hi ? `${pendingCount} दवा पर आपकी पुष्टि बाकी है` : `${pendingCount} medicine${pendingCount > 1 ? "s" : ""} still need your check`}>
                  {hi ? "ऊपर हर दवा का सही विकल्प चुनें। फिर बचत प्लान खुलेगा।" : "Pick the right option for each medicine above to see your savings plan."}
                </Notice>
              )}

              {result.esanjeevani.show && (
                <Card tone="warn" className="space-y-3">
                  <div className="flex items-start gap-3">
                    <IconTile icon={Stethoscope} tone="warn" size="sm" />
                    <div>
                      <div className="font-bold text-warn-800">{hi ? "मुफ़्त सरकारी डॉक्टर से पूछें" : "Ask a free government doctor"}</div>
                      <p className="text-[15px] text-warn-800">
                        {hi ? result.esanjeevani.summary_hi || result.esanjeevani.reason_hi : result.esanjeevani.summary_en || result.esanjeevani.reason_en}
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      variant="secondary"
                      size="sm"
                      icon={copiedSummary ? Check : ClipboardCopy}
                      onClick={() =>
                        handleCopyESanjeevani(
                          (hi ? result.esanjeevani.summary_hi || result.esanjeevani.copy_text_hi : result.esanjeevani.summary_en || result.esanjeevani.copy_text_en) || ""
                        )
                      }
                    >
                      {copiedSummary ? (hi ? "कॉपी हो गया" : "Copied") : hi ? "डॉक्टर के लिए नोट कॉपी करें" : "Copy note for doctor"}
                    </Button>
                    <ButtonLink href={result.esanjeevani.url} external size="sm" iconRight={ChevronRight}>
                      {hi ? "ई-संजीवनी खोलें" : "Open e-Sanjeevani"}
                    </ButtonLink>
                  </div>
                </Card>
              )}
            </>
          )}

          <details className="px-1 text-[13px] text-ink-500">
            <summary className="min-h-11 py-2 font-semibold">{hi ? "तकनीकी जानकारी" : "Technical details"}</summary>
            <div className="font-mono">
              {result.meta.provider}/{result.meta.model} · {result.meta.double_read} · AI {result.timing_ms.ai_ms}ms · DB {result.timing_ms.db_ms}ms
              {uploadStats ? ` · ${uploadStats}` : ""}
            </div>
          </details>
        </div>
      )}

      {previewUrl && (
        <BottomBar>
          {showPlanBar ? (
            <Button size="lg" full iconRight={ChevronRight} onClick={goToPlan}>
              {hi ? "बचत प्लान देखें" : "See savings plan"}
            </Button>
          ) : !result || result.image_check.verdict !== "ok" ? (
            <Button size="lg" full icon={ScanLine} loading={scanning} onClick={handleScan}>
              {scanning ? (hi ? "पढ़ रहे हैं…" : "Reading…") : hi ? "दवा खोजें" : "Find my medicines"}
            </Button>
          ) : (
            <Button size="lg" full disabled>
              {hi ? "ऊपर विकल्प चुनें" : "Pick options above"}
            </Button>
          )}
        </BottomBar>
      )}
    </Content>
  );
}
