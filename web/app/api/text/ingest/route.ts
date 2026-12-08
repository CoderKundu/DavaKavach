import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { apiError } from "@/lib/errors";
import { LineResult, SchemeCard } from "@/lib/levels";
import {
  decideInputLine,
  extractStrengthHint,
  matchesStrengthHint,
  RawSpokenLine,
} from "@/lib/match/resolve-line";
import { buildESanjeevani } from "@/lib/rules";
import { extractLinesFromDesiText } from "@/lib/text/ai-extract";
import {
  hasDevanagari,
  parseBilingualTextToLines,
  transliterateHindiToLatin,
} from "@/lib/text/normalize";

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

function makeAbstainedLine(lineNo: number, rawText: string): LineResult {
  return {
    line_no: lineNo,
    status: "not_found",
    read_as: rawText,
    medicine: null,
    flags: { locked: false, lock_reasons: [], rx_schedule: null, banned_fdc: false },
    switch_allowed: false,
    display: {
      badge: "gray",
      text_en: `"${rawText}" could not be safely verified — check spelling, strength, or form`,
      text_hi: `"${rawText}" की सुरक्षित पुष्टि नहीं हो सकी — नाम, ताकत (mg/mcg) या रूप जाँचें`,
    },
    levels: null,
    ticket: null,
    symptom_check: null,
    choices: null,
    voice_hi: `${rawText} की सुरक्षित पुष्टि नहीं हो सकी। कृपया नाम और ताकत जाँचें।`,
  };
}

const NON_IDENTITY_TOKENS = new Set([
  // Units & dosage forms
  "mg", "mcg", "gm", "ml", "iu", "tab", "tabs", "tablet", "tablets", "cap", "caps",
  "capsule", "capsules", "syp", "syrup", "syrups", "susp", "suspension", "inj",
  "injection", "injections", "drop", "drops", "cream", "ointment", "gel", "lotion",
  "inhaler", "sachet", "powder", "goli", "goliya", "goliyan", "suyi", "malham",
  // Stopwords / fillers
  "the", "and", "for", "with", "from", "take", "need", "want", "please", "doctor",
  "prescribed", "medicine", "medicines", "drug", "drugs", "mujhe", "dawa", "dawai",
  "chahiye", "dena", "dedo", "likhi", "hai", "hain", "aur", "par", "liye", "khali",
  "pet", "subah", "shaam", "raat", "roz", "din", "bar",
  // Symptom words
  "fever", "pain", "headache", "cold", "cough", "acidity", "gas", "bukhar", "dard",
  "khansi", "jukam", "sardi", "ulti", "dast", "allergy", "infection", "sugar",
  "diabetes", "thyroid", "skin", "sleep",
]);

function extractIdentityTokens(text: string): string[] {
  const latin = hasDevanagari(text) ? transliterateHindiToLatin(text) : text;
  return latin
    .toLowerCase()
    .replace(/\b\d+(?:\.\d+)?\s*(?:mg|mcg|gm|g|ml|l|iu|%)(?:\s*\/\s*\d*(?:\.\d+)?\s*(?:ml|l|gm|g))?\b/gi, " ")
    .replace(/[^a-z]+/g, " ")
    .split(/\s+/)
    .filter((t) => t.length >= 3 && !NON_IDENTITY_TOKENS.has(t));
}

function phoneticFold(s: string): string {
  return s
    .toLowerCase()
    .replace(/ph/g, "f")
    .replace(/c(?=[eiy])/g, "s")
    .replace(/[ckq]/g, "k")
    .replace(/z/g, "j")
    .replace(/v/g, "w")
    .replace(/([a-z])\1+/g, "$1");
}

function levenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  let prev = Array.from({ length: n + 1 }, (_, i) => i);
  for (let i = 1; i <= m; i++) {
    const curr = [i];
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    prev = curr;
  }
  return prev[n];
}

function tokenSimilarity(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const rawSim = 1 - levenshtein(a, b) / Math.max(a.length, b.length);
  const pa = phoneticFold(a);
  const pb = phoneticFold(b);
  const phonSim =
    pa === pb ? 0.95 : 1 - levenshtein(pa, pb) / Math.max(pa.length, pb.length);
  return Math.max(rawSim, phonSim);
}

/**
 * Measures whether the AI-extracted medicine name has defensible spelling / transliteration
 * support in the original user-typed source text (ignoring numbers, units, forms, stopwords,
 * and symptom words). Returns 0..1; require >= 0.65 to prevent hallucinated drug swaps.
 */
function medicineIdentityScore(sourceText: string, aiMedicineName: string | null): number {
  if (!aiMedicineName) return 0;
  const srcTokens = extractIdentityTokens(sourceText);
  const aiTokens = extractIdentityTokens(aiMedicineName);
  if (srcTokens.length === 0 || aiTokens.length === 0) return 0;

  let totalBest = 0;
  for (const aiTok of aiTokens) {
    let best = 0;
    for (const srcTok of srcTokens) {
      const sim = tokenSimilarity(srcTok, aiTok);
      if (sim > best) best = sim;
    }
    totalBest += best;
  }
  return totalBest / aiTokens.length;
}

const MIN_IDENTITY_SCORE = 0.65;

/**
 * Validates AI fallback lines against the original user-typed text/segments.
 * Never allows AI to alter, omit, or invent strength, unit, concentration, explicit dosage form,
 * or swap to an unsupported medicine name (e.g. "Nonsenseword 500mg" -> "Amoxicillin 500mg").
 */
function guardAiLineAgainstSource(
  aiLine: RawSpokenLine,
  src: { raw_text: string; medicine_name: string | null; strength: string | null; form: string }
): RawSpokenLine | null {
  // Require defensible medicine-name identity support in the source text
  const idScore = medicineIdentityScore(src.raw_text, aiLine.medicine_name);
  if (idScore < MIN_IDENTITY_SCORE) return null;

  const srcStrength = extractStrengthHint(src.medicine_name || "", src.strength, src.raw_text);
  const aiStrength = extractStrengthHint(aiLine.medicine_name || "", aiLine.strength, aiLine.raw_text);

  // Reject altered, omitted, or invented strength / unit / concentration
  if (srcStrength && !aiStrength) return null;
  if (!srcStrength && aiStrength) return null;
  if (
    srcStrength &&
    aiStrength &&
    (!matchesStrengthHint(aiStrength, srcStrength) || !matchesStrengthHint(srcStrength, aiStrength))
  ) {
    return null;
  }

  // Reject altered or contradicted explicit dosage form
  const srcForm = (src.form || "unknown").toLowerCase();
  const aiForm = (aiLine.form || "unknown").toLowerCase();
  if (srcForm !== "unknown" && aiForm !== "unknown" && srcForm !== aiForm) {
    return null;
  }

  // Preserve original user-typed raw_text, strength, and explicit form as ground truth
  return {
    ...aiLine,
    raw_text: src.raw_text,
    strength: srcStrength ?? aiLine.strength,
    form: srcForm !== "unknown" ? srcForm : aiForm,
  };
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
            if (parsed.lines.length > 0) {
              // Mixed or single-segment typed input: keep already-resolved non-not_found lines,
              // and validate AI fallback ONLY against the corresponding original user-typed segment.
              const usedAiIdx = new Set<number>();
              const mergedLines: LineResult[] = [];
              const mergedSchemes: SchemeCard[] = [];
              const mergedTriggers: string[] = [];
              const mergedAllNames: string[] = [];
              const mergedLockedNames: string[] = [];
              const mergedLockReasons: string[] = [];

              for (let i = 0; i < parsed.lines.length; i++) {
                const src = parsed.lines[i];
                const existing = resolved.lines[i];
                if (existing && existing.status !== "not_found") {
                  mergedLines.push(existing);
                  if (existing.read_as) mergedAllNames.push(existing.read_as);
                  if (existing.flags.locked || existing.status === "unsure") {
                    if (existing.read_as) mergedLockedNames.push(existing.read_as);
                  }
                  continue;
                }

                // Unambiguously associate an AI line with this source segment by drug-name identity.
                // On ties or insufficient identity evidence (< MIN_IDENTITY_SCORE), abstain — never positional fallback.
                let matchedIdx = -1;
                let bestScore = 0;
                let tie = false;
                for (let j = 0; j < aiOut.lines.length; j++) {
                  if (usedAiIdx.has(j)) continue;
                  const score = medicineIdentityScore(src.raw_text, aiOut.lines[j].medicine_name);
                  if (score > bestScore) {
                    bestScore = score;
                    matchedIdx = j;
                    tie = false;
                  } else if (score >= MIN_IDENTITY_SCORE && Math.abs(score - bestScore) < 1e-6) {
                    tie = true;
                  }
                }
                if (tie || bestScore < MIN_IDENTITY_SCORE) {
                  matchedIdx = -1;
                }

                if (matchedIdx === -1) {
                  mergedLines.push(existing || makeAbstainedLine(src.line_no, src.raw_text));
                  mergedTriggers.push("unsure");
                  mergedLockedNames.push(src.raw_text);
                  mergedLockReasons.push(`${src.raw_text} could not be safely verified`);
                  continue;
                }

                usedAiIdx.add(matchedIdx);
                const guarded = guardAiLineAgainstSource(aiOut.lines[matchedIdx], src);
                if (!guarded) {
                  mergedLines.push(makeAbstainedLine(src.line_no, src.raw_text));
                  mergedTriggers.push("unsure");
                  mergedLockedNames.push(src.raw_text);
                  mergedLockReasons.push(`${src.raw_text} strength/form mismatch in AI fallback`);
                  continue;
                }

                const singleRes = await decideInputLine({
                  readId,
                  line: { ...guarded, line_no: src.line_no },
                  source: "typed",
                });
                mergedLines.push(singleRes.line);
                mergedSchemes.push(...singleRes.schemes);
                mergedTriggers.push(...singleRes.esanjeevaniTriggers);
                if (singleRes.line.read_as) mergedAllNames.push(singleRes.line.read_as);
                if (
                  singleRes.line.flags.locked ||
                  singleRes.line.status === "not_found" ||
                  singleRes.line.status === "unsure"
                ) {
                  if (singleRes.line.read_as) mergedLockedNames.push(singleRes.line.read_as);
                }
                mergedLockReasons.push(...singleRes.lockReasonSummary);
              }

              // Keep schemes from preserved deterministic lines too
              mergedSchemes.push(...resolved.allSchemes);
              resolved = {
                lines: mergedLines,
                allSchemes: mergedSchemes,
                triggers: mergedTriggers.length ? mergedTriggers : resolved.triggers,
                allNames: mergedAllNames,
                lockedNames: mergedLockedNames,
                lockReasons: mergedLockReasons.length ? mergedLockReasons : resolved.lockReasons,
              };
            } else {
              // Conversational sentence where deterministic parser found 0 lines:
              // guard every AI line against the original full user text (never pass aiLn.medicine_name as source!)
              const guardedLines: RawSpokenLine[] = [];
              for (const aiLn of aiOut.lines) {
                const guarded = guardAiLineAgainstSource(aiLn, {
                  raw_text: trimmedText,
                  medicine_name: null,
                  strength: null,
                  form: "unknown",
                });
                if (guarded) guardedLines.push(guarded);
              }
              if (guardedLines.length > 0) {
                resolved = await resolveAllLines(readId, guardedLines);
              } else {
                resolved = {
                  lines: [makeAbstainedLine(1, trimmedText)],
                  allSchemes: [],
                  triggers: ["unsure"],
                  allNames: [trimmedText],
                  lockedNames: [trimmedText],
                  lockReasons: ["AI fallback contradicted original text"],
                };
              }
            }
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
