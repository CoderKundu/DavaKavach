import type { NextRequest } from "next/server";
import { api, body, json } from "@/lib/store/api";
import { storeId } from "@/lib/store/store-auth";
import { setStock, stockInput } from "@/lib/store/holds";

export function POST(req: NextRequest) {
  return api(async () => {
    return json(await setStock(storeId(req), await body(req, stockInput)));
  });
}
