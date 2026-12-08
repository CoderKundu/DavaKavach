import type { NextRequest } from "next/server";
import { z } from "zod";
import { ApiError, api, body, json } from "@/lib/store/api";
import { db } from "@/lib/store/db";
import { storeId } from "@/lib/store/store-auth";
import { pushConfig } from "@/lib/store/store-push";

const endpoint = z.string().max(2048).refine((value) => {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  return url.protocol === "https:" && !url.username && !url.password && !url.port && !url.hash && (
    url.hostname === "fcm.googleapis.com" || url.hostname === "updates.push.services.mozilla.com"
    || url.hostname.endsWith(".push.apple.com") || url.hostname.endsWith(".notify.windows.com")
    || url.hostname.endsWith(".wns.windows.com")
    || url.hostname === "web.push.apple.com"
  );
});

const subscription = z.object({
  endpoint: z.string().max(2048),
  keys: z.object({
    p256dh: z.string().regex(/^[\w-]{87}=?$/).transform((key) => key.replace(/=+$/, "")),
    auth: z.string().regex(/^[\w-]{22}(?:==)?$/).transform((key) => key.replace(/=+$/, "")),
  }),
});

export function GET(req: NextRequest) {
  return api(async () => {
    storeId(req);
    return json({ public_key: pushConfig()?.publicKey ?? null });
  });
}

export function POST(req: NextRequest) {
  return api(async () => {
    const id = storeId(req);
    if (!pushConfig()) throw new ApiError(503, "push_unavailable");
    const input = await body(req, subscription);
    if (!endpoint.safeParse(input.endpoint).success) throw new ApiError(400, "push_provider_unsupported");
    const saved = await db().query(
      `INSERT INTO store_push_subscriptions (place_id, endpoint, p256dh, auth) VALUES ($1, $2, $3, $4)
       ON CONFLICT (endpoint) DO UPDATE SET p256dh = excluded.p256dh, auth = excluded.auth
       WHERE store_push_subscriptions.place_id = excluded.place_id RETURNING id`,
      [id, input.endpoint, input.keys.p256dh, input.keys.auth],
    );
    if (!saved.rowCount) throw new ApiError(409, "bad_request");
    return json({ enabled: true });
  });
}

export function DELETE(req: NextRequest) {
  return api(async () => {
    const id = storeId(req);
    const input = await body(req, z.object({ endpoint }));
    await db().query("DELETE FROM store_push_subscriptions WHERE endpoint = $1 AND place_id = $2",
      [input.endpoint, id]);
    return json({ enabled: false });
  });
}
