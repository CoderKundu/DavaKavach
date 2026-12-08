import type { NextRequest } from "next/server";
import { z } from "zod";
import { api, body, json } from "@/lib/store/api";
import { db } from "@/lib/store/db";
import { storeId } from "@/lib/store/store-auth";

export function POST(req: NextRequest) {
  return api(async () => {
    const placeId = storeId(req);
    const { accepting } = await body(req, z.object({ accepting: z.boolean() }));
    await db().query(`UPDATE places SET accepting_searches_until = CASE WHEN $2::boolean
      THEN now() + interval '8 hours' ELSE NULL END WHERE id = $1`, [placeId, accepting]);
    return json({ accepting_searches: accepting });
  });
}
