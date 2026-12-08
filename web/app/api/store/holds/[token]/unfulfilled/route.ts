import type { NextRequest } from "next/server";
import { api, body, json } from "@/lib/store/api";
import { storeId } from "@/lib/store/store-auth";
import { releaseHold, releaseInput } from "@/lib/store/holds";

export function POST(req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  return api(async () => {
    const placeId = storeId(req);
    const input = req.body ? await body(req, releaseInput) : {};
    return json(await releaseHold(placeId, (await params).token.toUpperCase(), input.drug_codes));
  });
}
