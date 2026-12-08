import type { NextRequest } from "next/server";
import { api, json } from "@/lib/store/api";
import { storeId } from "@/lib/store/store-auth";
import { getHold } from "@/lib/store/holds";

export function GET(req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  return api(async () => {
    return json(await getHold(storeId(req), (await params).token.toUpperCase()));
  });
}
