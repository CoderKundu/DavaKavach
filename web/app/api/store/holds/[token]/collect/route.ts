import type { NextRequest } from "next/server";
import { api, json } from "@/lib/store/api";
import { storeId } from "@/lib/store/store-auth";
import { collect } from "@/lib/store/holds";

export function POST(req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  return api(async () => {
    return json(await collect(storeId(req), (await params).token.toUpperCase()));
  });
}
