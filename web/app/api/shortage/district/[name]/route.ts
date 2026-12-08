import type { NextRequest } from "next/server";
import { requireOfficer } from "@/lib/shortage/auth";
import { districtDetail, districtNames } from "@/lib/shortage/data";
import { ShortageError, handle, json } from "@/lib/shortage/http";
import { readFilters } from "@/lib/shortage/params";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// GET /api/shortage/district/Lucknow?days=7
export async function GET(req: NextRequest, { params }: { params: Promise<{ name: string }> }) {
  return handle(async () => {
    requireOfficer(req);
    const name = decodeURIComponent((await params).name).trim();
    if (!name || name.length > 60) throw new ShortageError(400, "bad_request");
    if (!(await districtNames()).includes(name)) throw new ShortageError(404, "district_not_found");
    return json(await districtDetail(name, readFilters(req).days));
  });
}
