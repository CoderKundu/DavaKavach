import { createHash, timingSafeEqual } from "node:crypto";
import { after } from "next/server";
import { z } from "zod";
import { ApiError, api, body, json } from "@/lib/store/api";
import { db, transaction } from "@/lib/store/db";
import { dispatchStorePush, pushConfig } from "@/lib/store/store-push";
import { maxOfferStores, queueStoreOffers, runStoreOffers } from "@/lib/store/store-offers";

export const maxDuration = 90;

const storeUid = z.string().trim().min(1).max(32);
const inputSchema = z.union([
  z.object({ request_id: z.string().uuid() }).strict(),
  z.object({ demo_store_uid: storeUid, backup_store_uids: z.array(storeUid).max(maxOfferStores - 1).optional() }).strict(),
]);

function requireAdmin(req: Request) {
  const key = process.env.ADMIN_SECRET;
  if (!key || key.length < 32) throw new ApiError(503, "push_unavailable");
  const digest = (value: string) => createHash("sha256").update(value).digest();
  if (!timingSafeEqual(digest(req.headers.get("authorization") ?? ""), digest(`Bearer ${key}`))) {
    throw new ApiError(401, "admin_auth_required");
  }
}

export function POST(req: Request) {
  return api(async () => {
    requireAdmin(req);
    const input = await body(req, inputSchema);
    let id: string;
    let firstStore: string | undefined;
    if ("demo_store_uid" in input) {
      if (process.env.DEMO_MODE !== "1") throw new ApiError(404, "not_found");
      const storeUids = [input.demo_store_uid, ...(input.backup_store_uids ?? [])];
      if (new Set(storeUids).size !== storeUids.length) throw new ApiError(400, "bad_request");
      const seeded = await transaction(async (client) => {
        const { rows } = await client.query<{ id: string }>(
          `SELECT p.id FROM unnest($1::text[]) WITH ORDINALITY AS t(uid, rank)
           JOIN places p ON p.store_uid = t.uid WHERE p.is_demo AND p.accepts_holds ORDER BY t.rank`, [storeUids],
        );
        if (rows.length !== storeUids.length) throw new ApiError(404, "not_found");
        const { rows: [request] } = await client.query<{ id: string }>(
          "INSERT INTO hold_requests (items) VALUES ($1::jsonb) RETURNING id",
          [JSON.stringify([{ salt_key: "simulated item 10mg | tablet", drug_code: 2147483646, qty_packs: 2 }])],
        );
        await queueStoreOffers(client, request.id, rows.map((store) => store.id));
        return { id: request.id, firstStore: rows[0].id };
      });
      id = seeded.id;
      firstStore = seeded.firstStore;
    } else {
      id = input.request_id;
      const result = await db().query("SELECT 1 FROM hold_requests WHERE id=$1", [id]);
      if (!result.rowCount) throw new ApiError(404, "not_found");
    }
    const configured = Boolean(pushConfig());
    if (firstStore) after(() => runStoreOffers(id, firstStore));
    try {
      const delivery = configured ? await dispatchStorePush(id) : null;
      return json({ request_id: id, push_configured: configured, delivery }, "demo_store_uid" in input ? 201 : 200);
    } catch (error) {
      if (!("demo_store_uid" in input)) throw error;
      // The demo request was committed. Expose its ID so a dispatch failure never requires reseeding it.
      console.error("Demo request push dispatch failed", error instanceof Error ? error.name : "Unknown error");
      return json({ request_id: id, push_configured: configured, delivery: null, push_error: true }, 201);
    }
  });
}
