import { NextResponse } from "next/server";
import { getSql } from "@/lib/db";
import { apiError } from "@/lib/errors";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const t0 = performance.now();
  try {
    const sql = getSql();
    await sql`SELECT 1 AS ok`;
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
