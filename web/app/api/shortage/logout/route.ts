import type { NextRequest } from "next/server";
import { setOfficerSession } from "@/lib/shortage/auth";
import { handle, json } from "@/lib/shortage/http";

export const runtime = "nodejs";

export function POST(req: NextRequest) {
  return handle(async () => setOfficerSession(req, json({ ok: true }), false));
}
