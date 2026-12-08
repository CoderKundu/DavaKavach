import type { NextRequest } from "next/server";
import { requireOfficer } from "@/lib/shortage/auth";
import { summary } from "@/lib/shortage/data";
import { handle, json } from "@/lib/shortage/http";
import { readFilters } from "@/lib/shortage/params";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// GET /api/shortage/summary?days=7|30&district=&salt_key=
export function GET(req: NextRequest) {
  return handle(async () => {
    requireOfficer(req);
    return json(await summary(readFilters(req)));
  });
}
