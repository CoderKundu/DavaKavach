import type { NextRequest } from "next/server";
import { api, json } from "@/lib/store/api";
import { storeId } from "@/lib/store/store-auth";
import { alerts } from "@/lib/store/holds";

export function GET(req: NextRequest) {
  return api(async () => {
    return json(await alerts(storeId(req)));
  });
}
