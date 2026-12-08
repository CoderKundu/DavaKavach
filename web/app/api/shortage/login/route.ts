import type { NextRequest } from "next/server";
import { z } from "zod";
import { checkOfficerKey, setOfficerSession } from "@/lib/shortage/auth";
import { ShortageError, handle, json } from "@/lib/shortage/http";

export const runtime = "nodejs";

const input = z.object({ key: z.string().min(1).max(200) });

export function POST(req: NextRequest) {
  return handle(async () => {
    const parsed = input.safeParse(await req.json().catch(() => null));
    if (!parsed.success) throw new ShortageError(400, "bad_request");
    checkOfficerKey(req, parsed.data.key);
    return setOfficerSession(req, json({ ok: true }));
  });
}
