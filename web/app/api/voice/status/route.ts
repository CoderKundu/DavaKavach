import { NextResponse } from "next/server";
import { getQuotaSnapshot, getVoiceConfig } from "@/lib/voice/quota";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const cfg = getVoiceConfig();
  return NextResponse.json(getQuotaSnapshot(cfg));
}
