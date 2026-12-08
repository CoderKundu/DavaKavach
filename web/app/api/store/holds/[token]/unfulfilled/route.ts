import type { NextRequest } from "next/server";
import { api, json } from "@/lib/store/api";
import { storeId } from "@/lib/store/store-auth";
import { releaseHold } from "@/lib/store/holds";

export function POST(req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  return api(async () => json(await releaseHold(storeId(req), (await params).token.toUpperCase())));
}
