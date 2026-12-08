import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { apiError } from "@/lib/errors";
import { LineResult, SchemeCard } from "@/lib/levels";
import { decideInputLine, RawSpokenLine } from "@/lib/match/resolve-line";
import { buildESanjeevani } from "@/lib/rules";
import { extractLinesFromDesiText } from "@/lib/text/ai-extract";
import { parseBilingualTextToLines } from "@/lib/text/normalize";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const TextIngestSchema = z.object({
  text: z.string().min(1).max(500),
  lang: z.enum(["hi", "en", "auto"]).optional().default("auto"),
  device_id: z.string().optional(),
});

function dedupeSchemes(all: SchemeCard[]): SchemeCard[] {
  const seen = new Set<string>();
  return all.filter((s) => {
    if (seen.has(s.scheme)) return false;
    seen.add(s.scheme);
    return true;
  });
}

async function resolveAllLines(readId: string, rawLines: RawSpokenLine[]) {
  const results = await Promise.all(
    rawLines.map((raw) =>
      decideInputLine({
        readId,
        line: raw,
        source: "typed",
      })
    )
  );

  const lines: LineResult[] = [];
  const allSchemes: SchemeCard[] = [];
  const triggers: string[] = [];
  const allNames: string[] = [];
  const lockedNames: string[] = [];
  const lockReasons: string[] = [];

  for (const res of results) {
    lines.push(res.line);
    allSchemes.push(...res.schemes);
    triggers.push(...res.esanjeevaniTriggers);
    if (res.line.read_as) allNames.push(res.line.read_as);
    if (
      res.line.flags.locked ||
      res.line.status === "not_found" ||
      res.line.status === "unsure"
    ) {
      if (res.line.read_as) lockedNames.push(res.line.read_as);
    }
    lockReasons.push(...res.lockReasonSummary);
  }

  return { lines, allSchemes, triggers, allNames, lockedNames, lockReasons };
}

/**
 * Bilingual (Hindi Devanagari + Hinglish + English) Text Ingestion Endpoint.
 * - Tier 1 (0 tokens): deterministic Hindi/Hinglish/English normalizer -> Neon matcher.
 * - Tier 2 (casual/desi NLP fallback): fires ONLY when Tier 1 returns 0 lines, any
 *   `not_found`, or a long conversational sentence (>5 words) has no `matched` line.
 */
export async function POST(req: NextRequest) {
  let body: z.infer<typeof TextIngestSchema>;
  try {
    body = TextIngestSchema.parse(await req.json());
  } catch {
    return apiError(
      400,
      "bad_request",
      "Please enter one or more medicine names (Hindi or English).",
      "कृपया एक या अधिक दवाओं के नाम लिखें (हिंदी या अंग्रेज़ी में)।"
    );
  }

  const t0 = performance.now();
  const trimmedText = body.text.trim();
  const wordCount = trimmedText.split(/\s+/).filter(Boolean).length;
  const parsed = parseBilingualTextToLines(trimmedText);
  const readId = "tx_" + crypto.randomBytes(4).toString("hex");

  // Guardrail: never prescribe medicines for symptom-only inputs (0 DB queries, 0 AI tokens)
  if (parsed.symptom_only && parsed.lines.length === 0) {
    return NextResponse.json({
      read_id: readId,
      transcript: trimmedText,
      language_detected: parsed.language_detected,
      needs_repeat: false,
      symptom_only: true,
      lines: [],
      schemes: [],
      esanjeevani: {
        show: true,
        url: "https://esanjeevani.mohfw.gov.in/",
        title_en: "Talk to a government doctor for free (e-Sanjeevani)",
        title_hi: "मुफ़्त सरकारी डॉक्टर से सलाह लें (ई-संजीवनी)",
        summary_en: `Symptoms shared: "${trimmedText}". DavaKavach does not prescribe medicines for symptoms — please consult a doctor for a prescription, then bring the medicine name here to find free or cheaper options.`,
        summary_hi: `बताए गए लक्षण: "${trimmedText}"। दवा-कवच लक्षणों के आधार पर दवा नहीं लिखता — कृपया मुफ़्त सरकारी डॉक्टर (ई-संजीवनी) से सलाह लें, फिर पर्ची की दवा यहाँ खोजें।`,
      },
      voice_hi:
        "हम लक्षणों के आधार पर दवा का सुझाव नहीं देते। कृपया डॉक्टर की पर्ची या दवा का नाम बताएँ, या ई-संजीवनी पर मुफ़्त सरकारी डॉक्टर से सलाह लें।",
      meta: {
        tier: "symptom-guardrail",
        provider: "deterministic",
        model: "symptom-guardrail",
        cached: false,
        latency_ms: Math.round(performance.now() - t0),
        tokens_in: 0,
        tokens_out: 0,
      },
    });
  }

  try {
    let resolved = await resolveAllLines(readId, parsed.lines);
    let languageDetected: string = parsed.language_detected;
    let meta = {
      tier: "text-zero-token",
      provider: "deterministic",
      model: "hindi-en-normalizer",
      cached: false,
      latency_ms: 0,
      tokens_in: 0,
      tokens_out: 0,
    };

    const hasNotFound = resolved.lines.some((l) => l.status === "not_found");
    const hasMatched = resolved.lines.some((l) => l.status === "matched");
    const needsDesiFallback =
      resolved.lines.length === 0 ||
      hasNotFound ||
      (wordCount > 5 && !hasMatched);

    if (needsDesiFallback) {
      try {
        const aiOut = await extractLinesFromDesiText({
          text: trimmedText,
          lang: body.lang,
          deviceId: body.device_id || "anon",
        });

        if (!aiOut.rate_limited) {
          languageDetected = aiOut.language_detected;
          meta = {
            tier: aiOut.cached ? "text-desi-nlp-cached" : "text-desi-nlp",
            provider: aiOut.provider,
            model: aiOut.model,
            cached: aiOut.cached,
            latency_ms: 0,
            tokens_in: aiOut.tokens_in,
            tokens_out: aiOut.tokens_out,
          };

          if (aiOut.lines.length > 0) {
            resolved = await resolveAllLines(readId, aiOut.lines);
          } else {
            // AI confirmed no medicine name was mentioned (e.g. symptoms only)
            resolved = {
              lines: [],
              allSchemes: [],
              triggers: ["unsure"],
              allNames: [],
              lockedNames: [],
              lockReasons: ["no medicine named"],
            };
          }
        }
      } catch {
        // Graceful fallback: keep Tier-1 deterministic output if AI is unreachable
      }
    }

    const esanjeevani = buildESanjeevani(
      resolved.triggers,
      resolved.allNames,
      resolved.lockedNames,
      resolved.lockReasons
    );

    const voiceHi =
      resolved.lines.length === 0
        ? "दवा का नाम समझ नहीं आया। कृपया सही दवा का नाम लिखें।"
        : resolved.lines.map((l) => l.voice_hi).join(" ");

    meta.latency_ms = Math.round(performance.now() - t0);

    return NextResponse.json({
      read_id: readId,
      transcript: trimmedText,
      normalized_text: parsed.normalized_text,
      language_detected: languageDetected,
      needs_repeat: resolved.lines.length === 0,
      lines: resolved.lines,
      schemes: dedupeSchemes(resolved.allSchemes),
      esanjeevani,
      voice_hi: voiceHi,
      meta,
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
