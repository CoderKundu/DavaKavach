import type { NextRequest } from "next/server";
import { ShortageError } from "@/lib/shortage/http";

export function readFilters(req: NextRequest) {
  const q = req.nextUrl.searchParams;
  const days = Number(q.get("days") ?? 7);
  if (!Number.isInteger(days) || days < 7 || days > 90) throw new ShortageError(400, "bad_request");
  const district = q.get("district")?.trim() || null;
  const saltKey = q.get("salt_key")?.trim() || null;
  if ((district && district.length > 60) || (saltKey && saltKey.length > 300)) throw new ShortageError(400, "bad_request");
  return { days, district, saltKey };
}
