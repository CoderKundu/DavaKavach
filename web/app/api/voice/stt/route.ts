import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { apiError } from "@/lib/errors";
import { LineResult, SchemeCard } from "@/lib/levels";
import { decideInputLine } from "@/lib/match/resolve-line";
import { buildESanjeevani } from "@/lib/rules";
import {
  checkAndReserveQuota,
  getCachedTranscription,
  getQuotaSnapshot,
  getVoiceConfig,
  hashAudioBuffer,
  hashDeviceId,
  recordTokenUsage,
  setCachedTranscription,
} from "@/lib/voice/quota";
import { TranscribeResult, transcribeVoice } from "@/lib/voice/transcribe";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ALLOWED_AUDIO_PREFIXES = [
  "audio/webm",
  "audio/ogg",
  "audio/mp4",
  "audio/m4a",
  "audio/x-m4a",
  "audio/wav",
  "audio/mpeg",
  "audio/mp3",
];

function isValidAudioMime(mime: string): boolean {
  const clean = (mime || "").split(";")[0].trim().toLowerCase();
  return ALLOWED_AUDIO_PREFIXES.includes(clean);
}

function dedupeSchemes(all: SchemeCard[]): SchemeCard[] {
  const seen = new Set<string>();
  const out: SchemeCard[] = [];
  for (const s of all) {
    if (!seen.has(s.scheme)) {
      seen.add(s.scheme);
      out.push(s);
    }
  }
  return out;
}

async function resolveExtractedLines(extract: TranscribeResult["extract"]) {
  const readId = "vc_" + crypto.randomBytes(4).toString("hex");
  const lines: LineResult[] = [];
  const allSchemes: SchemeCard[] = [];
  const triggers: string[] = [];
  const allNames: string[] = [];
  const lockedNames: string[] = [];
  const lockReasons: string[] = [];

  for (const raw of extract.lines) {
    const res = await decideInputLine({
      readId,
      line: raw,
      source: "voice",
    });
    lines.push(res.line);
    allSchemes.push(...res.schemes);
    triggers.push(...res.esanjeevaniTriggers);
    if (res.line.read_as) allNames.push(res.line.read_as);
    if (res.line.flags.locked || res.line.status === "not_found" || res.line.status === "unsure") {
      if (res.line.read_as) lockedNames.push(res.line.read_as);
    }
    lockReasons.push(...res.lockReasonSummary);
  }

  const esanjeevani = buildESanjeevani(triggers, allNames, lockedNames, lockReasons);
  const voiceHi =
    lines.length === 0
      ? "आपकी आवाज़ में दवा का नाम साफ़ नहीं सुनाई दिया। कृपया दोबारा बोलें या नाम लिखें।"
      : lines.map((l) => l.voice_hi).join(" ");

  return {
    read_id: readId,
    lines,
    schemes: dedupeSchemes(allSchemes),
    esanjeevani,
    voice_hi: voiceHi,
  };
}

export async function POST(req: NextRequest) {
  const cfg = getVoiceConfig();

  let formData: FormData;
  try {
    formData = await req.formData();
  } catch {
    return apiError(
      400,
      "bad_request",
      "Expected multipart/form-data with an audio file.",
      "कृपया ऑडियो फ़ाइल के साथ सही अनुरोध भेजें।"
    );
  }

  const file = formData.get("audio");
  const langRaw = String(formData.get("lang") || "hi").toLowerCase();
  const lang = langRaw === "en" ? "en" : "hi";
  const deviceId = String(formData.get("device_id") || "anon").slice(0, 64);
  const durationMs = Number(formData.get("duration_ms") || 0);

  if (!(file instanceof File) || file.size === 0) {
    return apiError(
      400,
      "audio_invalid",
      "Audio clip is missing or empty.",
      "आवाज़ रिकॉर्ड नहीं हुई। कृपया दोबारा बोलें।"
    );
  }

  if (file.type && !isValidAudioMime(file.type)) {
    return apiError(
      400,
      "audio_invalid",
      `Unsupported audio format (${file.type}).`,
      "यह ऑडियो फ़ॉर्मेट सपोर्ट नहीं करता।"
    );
  }

  if (file.size > cfg.maxBytes) {
    return apiError(
      413,
      "audio_too_large",
      `Audio clip exceeds ${Math.round(cfg.maxBytes / 1000)} KB limit for ${cfg.tier} tier. Keep it under ${cfg.maxSeconds}s.`,
      `ऑडियो फ़ाइल बहुत बड़ी है। कृपया ${cfg.maxSeconds} सेकंड के अंदर बोलें।`
    );
  }

  if (Number.isFinite(durationMs) && durationMs > (cfg.maxSeconds + 1) * 1000) {
    return apiError(
      400,
      "audio_too_long",
      `Clip must be ${cfg.maxSeconds} seconds or shorter on ${cfg.tier} tier.`,
      `कृपया ${cfg.maxSeconds} सेकंड से कम समय में बोलें।`
    );
  }

  let buf: Buffer | null = Buffer.from(await file.arrayBuffer());
  const audioHash = hashAudioBuffer(buf, lang);

  // Deduplication cache check (0 AI tokens spent on duplicate clips)
  const cached = getCachedTranscription<TranscribeResult>(audioHash);
  if (cached) {
    buf = null;
    const tDb = performance.now();
    const resolved = await resolveExtractedLines(cached.extract);
    const dbMs = Math.round(performance.now() - tDb);
    const snap = getQuotaSnapshot(cfg);
    return NextResponse.json({
      transcript: cached.extract.transcript,
      language_detected: cached.extract.language_detected,
      needs_repeat: cached.extract.needs_repeat,
      ...resolved,
      meta: {
        tier: cfg.tier,
        provider: cached.provider,
        model: cached.model,
        cached: true,
        ai_ms: 0,
        db_ms: dbMs,
        latency_ms: dbMs,
        tokens_in: 0,
        tokens_out: 0,
        quota: snap.usage,
        limits: snap.limits,
      },
    });
  }

  const deviceHash = hashDeviceId(deviceId);
  if (!cfg.mockMode) {
    const gate = checkAndReserveQuota(deviceHash, cfg);
    if (!gate.ok) {
      buf = null;
      if (gate.reason === "rpd") {
        return apiError(
          429,
          "daily_quota_reached",
          `Daily ${cfg.tier}-tier voice budget (${cfg.maxRpdGlobal} calls) reached. Use Browser Mic or switch VOICE_TIER=paid.`,
          "आज की वॉइस सीमा पूरी हो गई है। कृपया ब्राउज़र माइक या टाइप करके खोजें।",
          gate.retryAfterS
        );
      }
      return apiError(
        429,
        "rate_limited",
        `Voice rate limit reached (${cfg.tier} tier). Try again in ${gate.retryAfterS}s or use Browser Mic.`,
        `कृपया ${gate.retryAfterS} सेकंड बाद दोबारा बोलें।`,
        gate.retryAfterS
      );
    }
  }

  try {
    const result = await transcribeVoice(
      buf,
      file.type || "audio/webm",
      lang,
      cfg
    );
    buf = null;

    if (!cfg.mockMode) {
      recordTokenUsage(result.tokens_in, result.tokens_out);
      setCachedTranscription(audioHash, result, cfg.cacheTtlMs);
    }

    const tDb = performance.now();
    const resolved = await resolveExtractedLines(result.extract);
    const dbMs = Math.round(performance.now() - tDb);
    const snap = getQuotaSnapshot(cfg);

    return NextResponse.json({
      transcript: result.extract.transcript,
      language_detected: result.extract.language_detected,
      needs_repeat: result.extract.needs_repeat,
      ...resolved,
      meta: {
        tier: cfg.tier,
        provider: result.provider,
        model: result.model,
        cached: false,
        ai_ms: result.latency_ms,
        db_ms: dbMs,
        latency_ms: result.latency_ms + dbMs,
        tokens_in: result.tokens_in,
        tokens_out: result.tokens_out,
        quota: snap.usage,
        limits: snap.limits,
      },
    });
  } catch {
    buf = null;
    return apiError(
      502,
      "ai_unavailable",
      "Voice transcription is temporarily busy. Please try again or type the medicine name.",
      "आवाज़ समझने में दिक्कत आई। कृपया दोबारा बोलें या दवा का नाम टाइप करें।"
    );
  }
}
