import crypto from "node:crypto";
import { z } from "zod";
import {
  checkAndReserveQuota,
  getCachedTranscription,
  getVoiceConfig,
  hashDeviceId,
  recordTokenUsage,
  setCachedTranscription,
  VoiceConfig,
} from "../voice/quota";
import { RawSpokenLine } from "../match/resolve-line";

const DesiLineSchema = z.object({
  line_no: z.number().int().min(1).max(5).optional(),
  raw_text: z.string().default(""),
  medicine_name: z.string().nullable().default(null),
  strength: z.string().nullable().default(null),
  form: z
    .enum([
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
    ])
    .default("unknown"),
  confidence: z.number().min(0).max(1).default(0.85),
});

const DesiExtractSchema = z.object({
  language_detected: z
    .enum(["hi", "en", "hinglish", "other"])
    .default("hinglish"),
  lines: z.array(DesiLineSchema).max(5).default([]),
});

export interface DesiTextExtractResult {
  language_detected: "hi" | "en" | "hinglish" | "other";
  lines: RawSpokenLine[];
  provider: string;
  model: string;
  tokens_in: number;
  tokens_out: number;
  cached: boolean;
  rate_limited?: boolean;
  retry_after_s?: number;
}

const DESI_TEXT_SYSTEM_PROMPT = `You are the text-parsing step of DavaKavach (दवा-कवच), an Indian public-health medicine app for Uttar Pradesh.
Your ONLY job is to extract medicine names explicitly mentioned by the user in casual Hindi, Hinglish, Awadhi, Bhojpuri, or English text.

STRICT SAFETY RULES:
- NEVER invent, guess, or recommend a medicine from symptoms alone. If the user only describes symptoms (e.g. "pet me dard hai" or "bukhar hai") and does NOT mention any medicine name, return lines: [].
- NEVER suggest substitutes, generics, prices, or medical advice.
- Extract EVERY medicine explicitly mentioned (up to 5) in order.
- Normalize Devanagari or colloquial spellings into standard Indian brand/generic Latin spelling (e.g., "पैन डी" -> "Pan-D", "डोलो 650" -> "Dolo" with strength "650", "पैरासिटामोल" -> "Paracetamol", "पैंटोसिड" -> "Pantocid", "एज़िथ्रल" -> "Azithral").
- Keep suffixes like -D, -DSR, -SP, -CV, -M, -Plus, -Forte as part of medicine_name because they change the composition.
- Keep strength ONLY if the user wrote a number/unit (e.g. "40", "500mg", "650"). Never invent a strength.
- Map form words: goli/tablet/tab -> "tablet", cap/capsule -> "capsule", syp/syrup/dawai peene ki -> "syrup", injection/sui -> "injection", malham/cream/gel -> "cream_ointment_gel", otherwise "unknown".
- Return ONLY valid JSON matching the schema.`;

const GEMINI_DESI_SCHEMA = {
  type: "OBJECT",
  properties: {
    language_detected: {
      type: "STRING",
      enum: ["hi", "en", "hinglish", "other"],
    },
    lines: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          line_no: { type: "INTEGER" },
          raw_text: { type: "STRING" },
          medicine_name: { type: "STRING", nullable: true },
          strength: { type: "STRING", nullable: true },
          form: {
            type: "STRING",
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
          confidence: { type: "NUMBER" },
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
  },
  required: ["language_detected", "lines"],
};

function hashTextQuery(text: string, lang: string): string {
  return (
    "txt:" +
    crypto
      .createHash("sha256")
      .update(`${lang}:${text.trim().toLowerCase().replace(/\s+/g, " ")}`)
      .digest("hex")
  );
}

function normalizeLines(
  rawLines: z.infer<typeof DesiExtractSchema>["lines"]
): RawSpokenLine[] {
  return rawLines
    .filter((l) => l.medicine_name && l.medicine_name.trim().length > 0)
    .slice(0, 5)
    .map((l, idx) => ({
      line_no: idx + 1,
      raw_text: l.raw_text || l.medicine_name || "",
      medicine_name: l.medicine_name ? l.medicine_name.trim() : null,
      strength: l.strength ? l.strength.trim() : null,
      form: l.form || "unknown",
      confidence: l.confidence ?? 0.85,
    }));
}

async function callGeminiTextExtract(
  text: string,
  lang: string,
  cfg: VoiceConfig
): Promise<{
  parsed: z.infer<typeof DesiExtractSchema>;
  model: string;
  tokensIn: number;
  tokensOut: number;
}> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error("GEMINI_API_KEY is not configured");
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), cfg.timeoutMs);

  try {
    const model = cfg.model;
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      model
    )}:generateContent?key=${encodeURIComponent(apiKey)}`;

    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: controller.signal,
      body: JSON.stringify({
        systemInstruction: {
          parts: [{ text: DESI_TEXT_SYSTEM_PROMPT }],
        },
        contents: [
          {
            role: "user",
            parts: [
              {
                text: `User language hint: ${lang}. Extract ONLY explicitly named medicines from this message:\n"""\n${text}\n"""`,
              },
            ],
          },
        ],
        generationConfig: {
          temperature: 0,
          maxOutputTokens: cfg.maxOutputTokens,
          responseMimeType: "application/json",
          responseSchema: GEMINI_DESI_SCHEMA,
        },
      }),
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(
        `Gemini text extract failed (${res.status}): ${
          data?.error?.message || res.statusText
        }`
      );
    }

    const rawText =
      data?.candidates?.[0]?.content?.parts
        ?.map((p: { text?: string }) => p.text || "")
        .join("")
        .trim() || "{}";

    const parsed = DesiExtractSchema.parse(JSON.parse(rawText));
    const tokensIn = Number(data?.usageMetadata?.promptTokenCount || 0);
    const tokensOut = Number(data?.usageMetadata?.candidatesTokenCount || 0);

    return { parsed, model, tokensIn, tokensOut };
  } finally {
    clearTimeout(timer);
  }
}

async function callOpenAITextExtract(
  text: string,
  lang: string,
  cfg: VoiceConfig
): Promise<{
  parsed: z.infer<typeof DesiExtractSchema>;
  model: string;
  tokensIn: number;
  tokensOut: number;
}> {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) {
    throw new Error("OPENAI_API_KEY is not configured");
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), cfg.timeoutMs);

  try {
    const model = process.env.OPENAI_TEXT_MODEL || "gpt-4o-mini";
    const res = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      signal: controller.signal,
      body: JSON.stringify({
        model,
        temperature: 0,
        max_tokens: cfg.maxOutputTokens,
        response_format: { type: "json_object" },
        messages: [
          {
            role: "system",
            content:
              DESI_TEXT_SYSTEM_PROMPT +
              '\nOutput JSON shape: {"language_detected":"hi|en|hinglish|other","lines":[{"line_no":1,"raw_text":"...","medicine_name":"...","strength":null,"form":"tablet|capsule|syrup|unknown","confidence":0.9}]}',
          },
          {
            role: "user",
            content: `User language hint: ${lang}. Message:\n${text}`,
          },
        ],
      }),
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(
        `OpenAI text extract failed (${res.status}): ${
          data?.error?.message || res.statusText
        }`
      );
    }

    const rawText = data?.choices?.[0]?.message?.content?.trim() || "{}";
    const parsed = DesiExtractSchema.parse(JSON.parse(rawText));
    const tokensIn = Number(data?.usage?.prompt_tokens || 0);
    const tokensOut = Number(data?.usage?.completion_tokens || 0);

    return { parsed, model, tokensIn, tokensOut };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Tier-2 Casual/Desi NLP extractor for POST /api/text/ingest.
 * Only called when the 0-token Tier-1 normalizer cannot cleanly match a casual
 * Hindi/Hinglish/Awadhi/Bhojpuri sentence. Shares Free/Paid RPM/RPD caps and
 * 10-minute dedup cache with voice ingestion.
 */
export async function extractLinesFromDesiText(params: {
  text: string;
  lang: string;
  deviceId: string;
}): Promise<DesiTextExtractResult> {
  const cfg = getVoiceConfig();
  const cacheKey = hashTextQuery(params.text, params.lang);

  const cached = getCachedTranscription<DesiTextExtractResult>(cacheKey);
  if (cached) {
    return { ...cached, cached: true, tokens_in: 0, tokens_out: 0 };
  }

  if (cfg.mockMode) {
    return {
      language_detected: "hinglish",
      lines: [
        {
          line_no: 1,
          raw_text: params.text,
          medicine_name: "Pan-D",
          strength: null,
          form: "capsule",
          confidence: 0.9,
        },
      ],
      provider: "mock",
      model: "mock-desi-text",
      tokens_in: 0,
      tokens_out: 0,
      cached: false,
    };
  }

  const deviceHash = hashDeviceId(params.deviceId);
  const quota = checkAndReserveQuota(deviceHash, cfg);
  if (!quota.ok) {
    return {
      language_detected: "hinglish",
      lines: [],
      provider: cfg.provider,
      model: cfg.model,
      tokens_in: 0,
      tokens_out: 0,
      cached: false,
      rate_limited: true,
      retry_after_s: quota.retryAfterS,
    };
  }

  const out =
    cfg.provider === "openai"
      ? await callOpenAITextExtract(params.text, params.lang, cfg)
      : await callGeminiTextExtract(params.text, params.lang, cfg);

  recordTokenUsage(out.tokensIn, out.tokensOut);

  const result: DesiTextExtractResult = {
    language_detected: out.parsed.language_detected,
    lines: normalizeLines(out.parsed.lines),
    provider: cfg.provider,
    model: out.model,
    tokens_in: out.tokensIn,
    tokens_out: out.tokensOut,
    cached: false,
  };

  setCachedTranscription(cacheKey, result, cfg.cacheTtlMs);
  return result;
}
