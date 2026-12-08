import { z } from "zod";
import { VoiceConfig } from "./quota";

export const SpokenLineSchema = z.object({
  line_no: z.number().int().min(1),
  raw_text: z.string(),
  medicine_name: z.string().nullable(),
  strength: z.string().nullable(),
  form: z.enum([
    "tablet",
    "capsule",
    "syrup",
    "suspension",
    "injection",
    "drops",
    "cream_ointment_gel",
    "inhaler",
    "sachet_powder",
    "other",
    "unknown",
  ]),
  confidence: z.number().min(0).max(1),
});

export const VoiceExtractSchema = z.object({
  transcript: z.string(),
  language_detected: z.enum(["hi", "en", "hinglish", "awadhi_bhojpuri", "other"]),
  lines: z.array(SpokenLineSchema).max(5),
  symptom_hint: z.string().nullable(),
  needs_repeat: z.boolean(),
});

export type VoiceExtract = z.infer<typeof VoiceExtractSchema>;

export interface TranscribeResult {
  extract: VoiceExtract;
  provider: string;
  model: string;
  tokens_in: number;
  tokens_out: number;
  latency_ms: number;
}

const VOICE_SYSTEM_PROMPT = `You are a medical speech transcriber for DavaKavach (Uttar Pradesh, India).
STRICT RULE: ONLY transcribe and extract EVERY medicine the user actually spoke. NEVER suggest substitutes, generic salts, prices, or medical advice.
SILENCE RULE: If the audio is silent, noise-only, or has no clear human speech, return transcript="", lines=[], symptom_hint=null, needs_repeat=true. NEVER invent speech.

The user may speak in Hindi, Hinglish (Hindi + English medicine names), English, Awadhi, or Bhojpuri, and may name 1 to 5 medicines in one sentence (e.g. "X aur Y").
Rules:
1. transcript: Verbatim transcription of what was spoken. Empty string if no speech.
2. lines: Create ONE item per medicine mentioned (up to 5).
   - line_no: 1, 2, 3...
   - raw_text: Exact phrase for that medicine as spoken.
   - medicine_name: Medicine brand or salt name in standard Latin spelling, preserving exact letters/suffixes like "D", "DSR", "SR", "40", "650". Do NOT expand short brand names into different brands.
   - strength: Dosage strength ONLY if explicitly spoken (e.g. "40mg", "500mg", "650mg"), else null.
   - form: Map spoken form ("goli" -> "tablet", "capsule" -> "capsule", "syrup/peene ki dawa" -> "syrup", "malham/cream" -> "cream_ointment_gel", "drops" -> "drops", "suyi/injection" -> "injection"), else "unknown".
   - confidence: 0.0 to 1.0 (use < 0.75 if pronunciation was muffled or uncertain).
3. symptom_hint: Short English phrase ONLY if the user explicitly mentioned a symptom, else null.
4. needs_repeat: true if silent, noisy, or no medicine could be understood.
Return strictly valid JSON matching the schema.`;

const GEMINI_JSON_SCHEMA = {
  type: "object",
  properties: {
    transcript: { type: "string" },
    language_detected: {
      type: "string",
      enum: ["hi", "en", "hinglish", "awadhi_bhojpuri", "other"],
    },
    lines: {
      type: "array",
      items: {
        type: "object",
        properties: {
          line_no: { type: "integer" },
          raw_text: { type: "string" },
          medicine_name: { type: "string", nullable: true },
          strength: { type: "string", nullable: true },
          form: {
            type: "string",
            enum: [
              "tablet",
              "capsule",
              "syrup",
              "suspension",
              "injection",
              "drops",
              "cream_ointment_gel",
              "inhaler",
              "sachet_powder",
              "other",
              "unknown",
            ],
          },
          confidence: { type: "number" },
        },
        required: [
          "line_no",
          "raw_text",
          "medicine_name",
          "strength",
          "form",
          "confidence",
        ],
      },
    },
    symptom_hint: { type: "string", nullable: true },
    needs_repeat: { type: "boolean" },
  },
  required: [
    "transcript",
    "language_detected",
    "lines",
    "symptom_hint",
    "needs_repeat",
  ],
};

function normalizeMime(mime: string): string {
  const base = (mime || "audio/webm").split(";")[0].trim().toLowerCase();
  const allowed = new Set([
    "audio/webm",
    "audio/ogg",
    "audio/mp4",
    "audio/m4a",
    "audio/x-m4a",
    "audio/wav",
    "audio/mpeg",
    "audio/mp3",
  ]);
  if (!allowed.has(base)) return "audio/webm";
  if (base === "audio/m4a" || base === "audio/x-m4a") return "audio/mp4";
  if (base === "audio/mp3") return "audio/mpeg";
  return base;
}

async function callGeminiAudio(
  buf: Buffer,
  mime: string,
  lang: string,
  model: string,
  cfg: VoiceConfig
): Promise<TranscribeResult> {
  const key = process.env.GEMINI_API_KEY;
  if (!key) {
    throw new Error("GEMINI_API_KEY is not set");
  }

  const t0 = performance.now();
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    model
  )}:generateContent`;

  const userPrompt =
    lang === "en"
      ? "Listen to this audio clip (English or Hinglish) and extract EVERY medicine mentioned into lines[]."
      : "Listen to this audio clip (Hindi, Hinglish, Awadhi, or Bhojpuri) and extract EVERY medicine mentioned into lines[].";

  const body = {
    systemInstruction: { parts: [{ text: VOICE_SYSTEM_PROMPT }] },
    contents: [
      {
        role: "user",
        parts: [
          {
            inline_data: {
              mime_type: normalizeMime(mime),
              data: buf.toString("base64"),
            },
          },
          { text: userPrompt },
        ],
      },
    ],
    generationConfig: {
      temperature: 0,
      maxOutputTokens: cfg.maxOutputTokens,
      responseMimeType: "application/json",
      responseSchema: GEMINI_JSON_SCHEMA,
    },
  };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), cfg.timeoutMs);

  try {
    const res = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": key,
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });

    if (!res.ok) {
      const txt = await res.text();
      throw new Error(`Gemini HTTP ${res.status}: ${txt.slice(0, 300)}`);
    }

    const data = await res.json();
    const parts: Array<{ text?: string; thought?: boolean }> =
      data?.candidates?.[0]?.content?.parts || [];
    const rawText = parts
      .filter((p) => !p.thought && typeof p.text === "string")
      .map((p) => p.text)
      .join("")
      .trim();

    const parsed = VoiceExtractSchema.parse(JSON.parse(rawText));
    const usage = data?.usageMetadata || {};
    const tokensIn = Number(usage.promptTokenCount || 0);
    const tokensOut =
      Number(usage.candidatesTokenCount || 0) +
      Number(usage.thoughtsTokenCount || 0);

    return {
      extract: parsed,
      provider: "gemini",
      model,
      tokens_in: tokensIn,
      tokens_out: tokensOut,
      latency_ms: Math.round(performance.now() - t0),
    };
  } finally {
    clearTimeout(timer);
  }
}

function splitFreeTranscriptIntoLines(transcript: string): VoiceExtract["lines"] {
  const cleaned = transcript.trim();
  if (!cleaned) return [];
  const parts = cleaned
    .split(/\s+(?:aur|and|,|और|तथा)\s+/i)
    .map((p) => p.trim())
    .filter((p) => p.length >= 2)
    .slice(0, 5);

  return parts.map((p, idx) => ({
    line_no: idx + 1,
    raw_text: p,
    medicine_name: p,
    strength: null,
    form: "unknown" as const,
    confidence: 0.85,
  }));
}

async function callOpenAiAudio(
  buf: Buffer,
  mime: string,
  lang: string,
  model: string,
  cfg: VoiceConfig
): Promise<TranscribeResult> {
  const key = process.env.OPENAI_API_KEY;
  if (!key) {
    throw new Error("OPENAI_API_KEY is not set");
  }

  const t0 = performance.now();
  const normMime = normalizeMime(mime);
  const ext =
    normMime === "audio/mp4"
      ? "m4a"
      : normMime === "audio/wav"
        ? "wav"
        : normMime === "audio/mpeg"
          ? "mp3"
          : "webm";

  const form = new FormData();
  form.append(
    "file",
    new Blob([new Uint8Array(buf)], { type: normMime }),
    `clip.${ext}`
  );
  form.append("model", model);
  if (lang === "hi" || lang === "en") {
    form.append("language", lang);
  }
  form.append(
    "prompt",
    "Indian medicine brand names in Latin script (e.g. Pan D, Paracetamol, Thyronorm 50, Metformin 500)."
  );

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), cfg.timeoutMs);

  try {
    const res = await fetch("https://api.openai.com/v1/audio/transcriptions", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}` },
      body: form,
      signal: controller.signal,
    });

    if (!res.ok) {
      const txt = await res.text();
      throw new Error(`OpenAI HTTP ${res.status}: ${txt.slice(0, 300)}`);
    }

    const data = await res.json();
    const transcript = String(data?.text || "").trim();
    const lines = splitFreeTranscriptIntoLines(transcript);

    return {
      extract: {
        transcript,
        language_detected: lang === "en" ? "en" : "hi",
        lines,
        symptom_hint: null,
        needs_repeat: lines.length === 0,
      },
      provider: "openai",
      model,
      tokens_in: Number(data?.usage?.input_tokens || 0),
      tokens_out: Number(data?.usage?.output_tokens || 0),
      latency_ms: Math.round(performance.now() - t0),
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function transcribeVoice(
  buf: Buffer,
  mime: string,
  lang: string,
  cfg: VoiceConfig
): Promise<TranscribeResult> {
  if (cfg.mockMode) {
    return {
      extract: {
        transcript: "mujhe Pan D aur Paracetamol ki goli recommend kari gayi hai",
        language_detected: "hinglish",
        lines: [
          {
            line_no: 1,
            raw_text: "Pan D",
            medicine_name: "Pan D",
            strength: null,
            form: "tablet",
            confidence: 0.94,
          },
          {
            line_no: 2,
            raw_text: "Paracetamol",
            medicine_name: "Paracetamol",
            strength: null,
            form: "tablet",
            confidence: 0.96,
          },
        ],
        symptom_hint: null,
        needs_repeat: false,
      },
      provider: "mock",
      model: "mock-zero-token",
      tokens_in: 0,
      tokens_out: 0,
      latency_ms: 10,
    };
  }

  if (cfg.provider === "openai") {
    try {
      return await callOpenAiAudio(buf, mime, lang, cfg.model, cfg);
    } catch (err) {
      if (process.env.GEMINI_API_KEY) {
        return await callGeminiAudio(
          buf,
          mime,
          lang,
          "gemini-3.5-flash-lite",
          cfg
        );
      }
      throw err;
    }
  }

  try {
    return await callGeminiAudio(buf, mime, lang, cfg.model, cfg);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const retryable = msg.includes("429") || msg.includes("503");
    if (retryable && cfg.fallbackModel && cfg.fallbackModel !== cfg.model) {
      return await callGeminiAudio(buf, mime, lang, cfg.fallbackModel, cfg);
    }
    throw err;
  }
}
