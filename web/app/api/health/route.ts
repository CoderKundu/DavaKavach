import { NextResponse } from "next/server";
import { db } from "@/lib/store/db";
import { apiError } from "@/lib/errors";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const t0 = performance.now();
  try {
    const schemaCheck = await db().query<{
      ok: number;
      has_searches: boolean;
      has_hold_lines: boolean;
      has_checked: boolean;
      has_shift_col: boolean;
      has_simulated_col: boolean;
    }>(`
      SELECT
        1 AS ok,
        to_regclass('public.prescription_searches') IS NOT NULL AS has_searches,
        to_regclass('public.prescription_hold_lines') IS NOT NULL AS has_hold_lines,
        to_regclass('public.prescription_checked_medicines') IS NOT NULL AS has_checked,
        EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name = 'places' AND column_name = 'accepting_searches_until'
        ) AS has_shift_col,
        EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name = 'stock_answer_log' AND column_name = 'simulated'
        ) AS has_simulated_col
    `);
    const row = schemaCheck.rows[0];
    if (
      !row?.has_searches ||
      !row?.has_hold_lines ||
      !row?.has_checked ||
      !row?.has_shift_col ||
      !row?.has_simulated_col
    ) {
      return apiError(
        503,
        "db_unavailable",
        "Database schema is missing required prescription-search migrations.",
        "डेटाबेस अपडेट अधूरा है। कृपया थोड़ी देर बाद प्रयास करें।"
      );
    }
    const dbMs = Math.round(performance.now() - t0);

    return NextResponse.json({
      ok: true,
      db_ms: dbMs,
      region: process.env.VERCEL_REGION || "local",
      ai_provider: process.env.AI_PROVIDER || "gemini",
      voice_tier: process.env.VOICE_TIER || "free",
      version: process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) || "dev",
    });
  } catch {
    return apiError(
      503,
      "db_unavailable",
      "Database is temporarily unreachable.",
      "डेटाबेस अभी उपलब्ध नहीं है। कृपया थोड़ी देर बाद प्रयास करें।"
    );
  }
}
