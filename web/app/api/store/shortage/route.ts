import type { NextRequest } from "next/server";
import { api, json } from "@/lib/store/api";
import { storeId } from "@/lib/store/store-auth";
import { storeShortages } from "@/lib/shortage/data";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// GET /api/store/shortage -> medicines this Kendra said "not in stock" for in the last 7 days (order list)
export function GET(req: NextRequest) {
  return api(async () => json(await storeShortages(storeId(req))));
}
