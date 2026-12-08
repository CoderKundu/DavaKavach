import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import {
  doubleReadPrescription,
  doReadsAgreeOnLine,
} from "@/lib/ai/read";
import { apiError } from "@/lib/errors";
import { LineResult, SchemeCard } from "@/lib/levels";
import { decideInputLine } from "@/lib/match/resolve-line";
import { buildESanjeevani } from "@/lib/rules";
import { hashDeviceId, recordTokenUsage } from "@/lib/voice/quota";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_IMAGE_BYTES = 4 * 1024 * 1024; // 4 MB
const ALLOWED_MIME = new Set(["image/jpeg", "image/png", "image/webp"]);
const READ_LIMIT_PER_HOUR = 20;

// In-memory 1-hour sliding window per device for /api/read
const g = globalThis as unknown as {
  __dkReadRate?: Map<string, number[]>;
};

function checkReadRateLimit(deviceHash: string): {
  ok: boolean;
  retryAfterS: number;
} {
  if (!g.__dkReadRate) g.__dkReadRate = new Map();
  const now = Date.now();
  const cutoff = now - 3600_000;
  const prev = (g.__dkReadRate.get(deviceHash) || []).filter((t) => t > cutoff);

  if (prev.length >= READ_LIMIT_PER_HOUR) {
    const retryAfterS = Math.max(
      1,
      Math.ceil((prev[0] + 3600_000 - now) / 1000)
    );
    g.__dkReadRate.set(deviceHash, prev);
    return { ok: false, retryAfterS };
  }

  prev.push(now);
  g.__dkReadRate.set(deviceHash, prev);
  return { ok: true, retryAfterS: 0 };
}

function dedupeSchemes(all: SchemeCard[]): SchemeCard[] {
  const seen = new Set<string>();
  return all.filter((s) => {
    if (seen.has(s.scheme)) return false;
    seen.add(s.scheme);
    return true;
  });
}

const IMAGE_CHECK_MESSAGES: Record<
  string,
  { en: string; hi: string }
> = {
  blurry: {
    en: "The photo looks blurry. Please hold steady in good light and retake.",
    hi: "फोटो धुंधली लग रही है। कृपया रोशनी में हाथ स्थिर रखकर दोबारा फोटो लें।",
  },
  cropped_or_dark: {
    en: "The prescription is too dark or cut off. Please place the full page in bright light.",
    hi: "पर्चा बहुत अंधेरा या कटा हुआ है। कृपया पूरा पर्चा रोशनी में रखकर दोबारा फोटो लें।",
  },
  selfie_or_person: {
    en: "Please upload a photo of your prescription or medicine strip, not a person.",
    hi: "कृपया डॉक्टर के पर्चे या दवा के पत्ते की फोटो अपलोड करें।",
  },
  not_medical: {
    en: "This does not look like a prescription or medicine strip. Please upload a valid prescription.",
    hi: "यह डॉक्टर का पर्चा या दवा का पत्ता नहीं लग रहा है। कृपया सही फोटो अपलोड करें।",
  },
};

export async function POST(req: NextRequest) {
  const tStart = performance.now();
  let form: FormData;

  try {
    form = await req.formData();
  } catch {
    return apiError(
      400,
      "bad_request",
      "Expected multipart/form-data with an image file.",
      "कृपया पर्चे या दवा की फोटो भेजें।"
    );
  }

  const image = form.get("image");
  const deviceId = String(form.get("device_id") || "anon");

  if (!(image instanceof File)) {
    return apiError(
      400,
      "bad_request",
      "Missing image file in upload.",
      "फोटो प्राप्त नहीं हुई। कृपया दोबारा प्रयास करें।"
    );
  }

  const mime = (image.type || "").toLowerCase();
  if (!ALLOWED_MIME.has(mime)) {
    return apiError(
      400,
      "image_invalid",
      "Only JPEG, PNG, or WebP images are supported.",
      "केवल JPEG, PNG या WebP फोटो ही स्वीकार की जाती हैं।"
    );
  }

  if (image.size === 0 || image.size > MAX_IMAGE_BYTES) {
    return apiError(
      413,
      "image_too_large",
      "Image must be under 4 MB. Please retake or compress.",
      "फोटो 4 MB से कम होनी चाहिए। कृपया दोबारा फोटो लें।"
    );
  }

  const deviceHash = hashDeviceId(deviceId);
  const rate = checkReadRateLimit(deviceHash);
  if (!rate.ok) {
    return apiError(
      429,
      "rate_limited",
      "Hourly scan limit reached. Please try again shortly.",
      "प्रति घंटे की सीमा पूरी हो गई है। कृपया थोड़ी देर बाद प्रयास करें।",
      rate.retryAfterS
    );
  }

  const readId = "rx_" + crypto.randomBytes(4).toString("hex");
  const imageBuf = Buffer.from(await image.arrayBuffer());

  let readOut;
  try {
    readOut = await doubleReadPrescription(imageBuf, mime);
    recordTokenUsage(readOut.tokensIn, readOut.tokensOut);
  } catch {
    return apiError(
      503,
      "ai_unavailable",
      "Prescription reader is temporarily busy. Please try again or type the medicine name.",
      "पर्चा पढ़ने की सेवा अभी व्यस्त है। कृपया दोबारा प्रयास करें या दवा का नाम लिखें।"
    );
  } finally {
    // Zero-PII guarantee: overwrite image bytes in RAM immediately
    imageBuf.fill(0);
  }

  const { read1, read2, doubleReadMode } = readOut;

  // Image quality / medical relevance gate
  if (read1.image_check.verdict !== "ok") {
    const msg =
      IMAGE_CHECK_MESSAGES[read1.image_check.verdict] ||
      IMAGE_CHECK_MESSAGES.not_medical;
    return NextResponse.json({
      read_id: readId,
      image_check: {
        verdict: read1.image_check.verdict,
        image_kind: read1.image_check.image_kind,
        reason: read1.image_check.reason,
        message_en: msg.en,
        message_hi: msg.hi,
      },
      lines: [],
      strip: null,
      schemes: [],
      esanjeevani: buildESanjeevani([], [], [], []),
      voice_hi: msg.hi,
      meta: {
        provider: readOut.provider,
        model: readOut.model,
        double_read: doubleReadMode,
        tokens_in: readOut.tokensIn,
        tokens_out: readOut.tokensOut,
      },
      timing_ms: {
        ai_ms: readOut.aiMs,
        db_ms: 0,
        total_ms: Math.round(performance.now() - tStart),
      },
    });
  }

  // Deterministic Neon matching + safety locks + double-read agreement check
  const tDb = performance.now();
  try {
    const activeLines = read1.lines.filter((l) => !l.crossed_out);
    const lines: LineResult[] = [];
    const allSchemes: SchemeCard[] = [];
    const triggers: string[] = [];
    const allNames: string[] = [];
    const lockedNames: string[] = [];
    const lockReasons: string[] = [];

    let agreedCount = 0;

    const settled = await Promise.all(
      activeLines.map(async (rxLine, i) => {
        const readsAgree = doReadsAgreeOnLine(rxLine, read2, i);
        if (readsAgree) agreedCount++;

        if (rxLine.read_status === "unreadable" || !rxLine.medicine_name) {
          return {
            line: {
              line_no: i + 1,
              status: "unsure" as const,
              read_as: null,
              medicine: null,
              flags: {
                locked: false,
                lock_reasons: [],
                rx_schedule: null,
                banned_fdc: false,
              },
              switch_allowed: false,
              display: {
                badge: "gray" as const,
                text_en: "Handwriting unreadable — edit name or ask doctor",
                text_hi: "लिखावट पढ़ी नहीं जा सकी — नाम लिखें या डॉक्टर से पूछें",
              },
              levels: null,
              ticket: null,
              symptom_check: null,
              choices: null,
              voice_hi:
                "इस दवा की लिखावट साफ़ नहीं है। कृपया डॉक्टर या फार्मासिस्ट से पूछें।",
            },
            schemes: [] as SchemeCard[],
            esanjeevaniTriggers: ["unsure"],
            lockReasonSummary: ["unreadable handwriting"],
          };
        }

        const forceConfirmBySymptom =
          doubleReadMode === "single_fallback" ||
          !readsAgree ||
          rxLine.read_status !== "clear" ||
          rxLine.confidence < 0.78;

        return await decideInputLine({
          readId,
          line: {
            line_no: i + 1,
            raw_text: rxLine.raw_text,
            medicine_name: rxLine.medicine_name,
            strength: rxLine.strength,
            form: rxLine.form,
            confidence: rxLine.confidence,
          },
          source: "photo",
          forceConfirmBySymptom,
        });
      })
    );

    for (const decided of settled) {
      lines.push(decided.line);
      allSchemes.push(...decided.schemes);
      triggers.push(...decided.esanjeevaniTriggers);
      if (decided.line.read_as) allNames.push(decided.line.read_as);
      if (
        decided.line.flags.locked ||
        decided.line.status === "not_found" ||
        decided.line.status === "unsure"
      ) {
        if (decided.line.read_as) lockedNames.push(decided.line.read_as);
      }
      lockReasons.push(...decided.lockReasonSummary);
    }

    const dbMs = Math.round(performance.now() - tDb);
    const totalMs = Math.round(performance.now() - tStart);

    const esanjeevani = buildESanjeevani(
      triggers,
      allNames,
      lockedNames,
      lockReasons
    );

    const voiceHi =
      lines.length === 0
        ? "पर्चे में कोई दवा नहीं मिली। कृपया साफ़ फोटो दोबारा अपलोड करें।"
        : lines.map((l) => l.voice_hi).join(" ");

    const doubleReadSummary =
      doubleReadMode === "single_fallback"
        ? "single_fallback"
        : activeLines.length > 0 && agreedCount === activeLines.length
        ? "agreed"
        : "partial_disagreement";

    const isStrip =
      read1.image_check.image_kind === "medicine_strip" ||
      read1.image_check.image_kind === "medicine_box_or_bottle";

    return NextResponse.json({
      read_id: readId,
      image_check: {
        verdict: read1.image_check.verdict,
        image_kind: read1.image_check.image_kind,
        reason: read1.image_check.reason,
        message_en: "Prescription read successfully.",
        message_hi: "पर्चा सफलतापूर्वक पढ़ा गया।",
      },
      lines,
      strip: isStrip ? read1.strip : null,
      schemes: dedupeSchemes(allSchemes),
      esanjeevani,
      voice_hi: voiceHi,
      meta: {
        provider: readOut.provider,
        model: readOut.model,
        double_read: doubleReadSummary,
        crossed_out_skipped: read1.lines.length - activeLines.length,
        tokens_in: readOut.tokensIn,
        tokens_out: readOut.tokensOut,
      },
      timing_ms: {
        ai_ms: readOut.aiMs,
        db_ms: dbMs,
        total_ms: totalMs,
      },
    });
  } catch {
    return apiError(
      503,
      "db_unavailable",
      "Database temporarily unreachable.",
      "डेटाबेस अभी उपलब्ध नहीं है। कृपया थोड़ी देर बाद प्रयास करें।"
    );
  }
}
