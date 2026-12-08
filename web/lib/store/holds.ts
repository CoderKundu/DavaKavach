import { randomInt } from "node:crypto";
import type { PoolClient } from "pg";
import { z } from "zod";
import { ApiError } from "./api";
import { db, transaction } from "./db";
import { advanceStoreOffer, offerSeconds } from "./store-offers";

const saltKey = z.string().trim().min(1).max(300);
const requestId = z.string().uuid();
const alphabet = "ACDEFGHJKMNPQRTUVWXY34679";
const tokenPattern = /^DK-[ACDEFGHJKMNPQRTUVWXY34679]{4}$/;
const itemSchema = z.object({
  salt_key: saltKey,
  drug_code: z.number().int().positive(),
  qty_packs: z.number().int().min(1).max(5),
});
const orderSchema = z.array(itemSchema).min(1).max(5);

export const replyInput = z.discriminatedUnion("answer", [
  z.object({ request_id: requestId, answer: z.literal("yes") }),
  z.object({
    request_id: requestId,
    answer: z.literal("not_in_stock"),
    missing_salt_keys: z.array(saltKey).min(1).max(5).optional(),
  }),
]);
export const stockInput = z.object({ salt_key: saltKey, in_stock: z.boolean() });
export const releaseInput = z.object({ drug_codes: z.array(z.number().int().positive()).min(1).max(5).optional() });

export async function recordStock(client: PoolClient, placeId: string, key: string, inStock: boolean) {
  await client.query(
    `INSERT INTO stock_answers (place_id, salt_key, in_stock)
     VALUES ($1, $2, $3)
     ON CONFLICT (place_id, salt_key) DO UPDATE
     SET in_stock = EXCLUDED.in_stock, answered_at = now(), expires_at = now() + interval '6 hours'`,
    [placeId, key, inStock],
  );
  await client.query(
    `INSERT INTO stock_answer_log (place_id, salt_key, in_stock, simulated)
     SELECT $1, $2, $3, COALESCE(is_demo, false) FROM places WHERE id = $1`,
    [placeId, key, inStock],
  );
  if (!inStock) {
    await client.query(
      `INSERT INTO shortage_counts (district, salt_key, day)
       SELECT district, $2, (now() AT TIME ZONE 'Asia/Kolkata')::date
       FROM places WHERE id = $1 AND district IS NOT NULL
       ON CONFLICT (district, salt_key, day) DO UPDATE SET n = shortage_counts.n + 1`,
      [placeId, key],
    );
  }
}

function presentItems(items: string) { return `(
  SELECT jsonb_agg(jsonb_build_object(
    'salt_key', item->'salt_key',
    'drug_code', item->'drug_code',
    'qty_packs', item->'qty_packs',
    'generic_name', coalesce(j.generic_name, item->>'salt_key')
  ) ORDER BY position)
  FROM jsonb_array_elements(${items}) WITH ORDINALITY AS i(item, position)
  LEFT JOIN ja_products j ON j.drug_code::text = item->>'drug_code' AND j.salt_key = item->>'salt_key'
) AS items, EXISTS (
  SELECT 1 FROM jsonb_array_elements(${items}) AS i(item)
  JOIN ja_products j ON j.drug_code::text = i.item->>'drug_code' AND j.salt_key = i.item->>'salt_key'
  JOIN rx_schedule rx ON rx.salt = ANY(j.salts) AND rx.schedule IN ('H', 'H1')
) AS prescription_required`; }

function offerItems(codes: "requested_codes" | "offered_codes") { return `CASE WHEN t.offer_id IS NULL THEN r.items ELSE coalesce((
  SELECT jsonb_agg(item ORDER BY position)
  FROM jsonb_array_elements(r.items) WITH ORDINALITY AS i(item, position)
  WHERE (item->>'drug_code')::int = ANY(t.${codes})
), '[]'::jsonb) END`; }
const heldItems = `CASE WHEN NOT h.prescription_search THEN r.items ELSE coalesce((
  SELECT jsonb_agg(item ORDER BY position)
  FROM jsonb_array_elements(r.items) WITH ORDINALITY AS i(item, position)
  JOIN prescription_hold_lines line ON line.token = h.token AND line.drug_code = (item->>'drug_code')::int
    AND (line.released_at IS NULL OR h.status = 'unfulfilled')
), '[]'::jsonb) END`;

export async function alerts(placeId: string) {
  const requestedItems = offerItems("requested_codes");
  const { rows: [store] } = await db().query(`
    SELECT p.store_uid, p.name, p.is_demo, now() AS server_time,
           coalesce(p.accepting_searches_until > now(), false) AS accepting_searches,
           coalesce((SELECT jsonb_agg(entry ORDER BY entry.deadline_at) FROM (
             SELECT r.id AS request_id, coalesce(t.offer_expires_at - ${offerSeconds} * interval '1 second', r.created_at) AS pinged_at,
                    least(t.offer_expires_at, r.deadline_at) AS deadline_at,
                    ceil(extract(epoch FROM least(t.offer_expires_at, r.deadline_at) - now()))::int AS seconds_left,
                    t.offer_id, ${presentItems(requestedItems)},
                    ARRAY(SELECT a.salt_key FROM jsonb_array_elements(${requestedItems}) AS requested(item)
                      JOIN stock_answers a ON a.place_id = t.place_id AND a.salt_key = requested.item->>'salt_key'
                      WHERE t.offer_id IS NOT NULL AND NOT a.in_stock AND a.expires_at > now()
                      ORDER BY a.salt_key) AS cached_out_of_stock_keys
             FROM hold_request_targets t JOIN hold_requests r ON r.id = t.request_id
             WHERE t.place_id = p.id AND t.status = 'pinged' AND r.status = 'waiting'
               AND least(t.offer_expires_at, r.deadline_at) > now()
             ORDER BY deadline_at LIMIT 100
           ) entry), '[]'::jsonb) AS pending,
           coalesce((SELECT jsonb_agg(entry ORDER BY entry.expires_at) FROM (
             SELECT h.token, h.expires_at, h.prescription_search, ${presentItems(heldItems)}
             FROM holds h JOIN hold_requests r ON r.id = h.request_id
             WHERE h.place_id = p.id AND h.status = 'active' AND h.expires_at > now()
             ORDER BY h.expires_at LIMIT 100
           ) entry), '[]'::jsonb) AS active_holds,
           coalesce((SELECT jsonb_agg(entry ORDER BY entry.expires_at) FROM (
             SELECT t.offer_id, t.availability_expires_at AS expires_at, ${presentItems(offerItems("offered_codes"))}
             FROM hold_request_targets t JOIN hold_requests r ON r.id = t.request_id
             WHERE t.place_id = p.id AND t.offer_id IS NOT NULL AND t.status = 'yes' AND r.status = 'waiting'
               AND t.availability_expires_at > now() ORDER BY t.availability_expires_at LIMIT 100
           ) entry), '[]'::jsonb) AS provisional_offers
    FROM places p WHERE p.id = $1`, [placeId]);
  if (!store) throw new ApiError(401, "store_auth_required");
  return store;
}

export async function issueHold(client: PoolClient, id: string, placeId: string, prescriptionSearch = false) {
  for (let attempt = 0; attempt < 10; attempt++) {
    const token = "DK-" + Array.from({ length: 4 }, () => alphabet[randomInt(alphabet.length)]).join("");
    const { rows: [hold] } = await client.query(
      `INSERT INTO holds (token, request_id, place_id, expires_at, prescription_search)
       VALUES ($1, $2, $3, clock_timestamp() + interval '2 hours', $4)
       ON CONFLICT (token) DO NOTHING RETURNING token, expires_at`, [token, id, placeId, prescriptionSearch],
    );
    if (hold) return hold;
  }
  throw new Error("Could not allocate hold token");
}

export async function reply(placeId: string, input: z.infer<typeof replyInput>) {
  return transaction(async (client) => {
    const id = input.request_id;
    await client.query("SELECT id FROM hold_requests WHERE id = $1 FOR UPDATE", [id]);
    const { rows: [request] } = await client.query(
      `SELECT r.items, r.status, LEAST(t.offer_expires_at, r.deadline_at) > clock_timestamp() AS open,
              t.status AS target_status, t.offer_rank
       FROM hold_requests r JOIN hold_request_targets t ON t.request_id = r.id
       WHERE r.id = $1 AND t.place_id = $2 AND t.offer_id IS NULL`, [id, placeId],
    );
    if (!request) throw new ApiError(404, "not_found");
    if (request.target_status === "not_in_stock" && input.answer === "not_in_stock") {
      return { status: "recorded" };
    }
    if (request.target_status === "yes" && input.answer === "yes") {
      const { rows: [hold] } = await client.query(
        `SELECT token, expires_at FROM holds
         WHERE request_id = $1 AND place_id = $2
           AND status = 'active' AND expires_at > clock_timestamp()`, [id, placeId],
      );
      if (hold && request.status === "held") return { status: "held", ...hold };
    }
    if (!request.open || request.status !== "waiting" || request.target_status !== "pinged") {
      throw new ApiError(409, "request_closed");
    }

    const order = orderSchema.safeParse(request.items);
    if (!order.success) throw new ApiError(409, "invalid_hold_items");
    const keys = [...new Set(order.data.map((item) => item.salt_key))].sort();
    if (input.answer === "yes") {
      const hold = await issueHold(client, id, placeId);
      await client.query("UPDATE hold_requests SET status = 'held' WHERE id = $1", [id]);
      await client.query(
        `UPDATE hold_request_targets
         SET status = CASE WHEN place_id = $2 THEN 'yes' ELSE 'cancelled' END,
             answered_at = CASE WHEN place_id = $2 THEN now() ELSE answered_at END
         WHERE request_id = $1 AND status IN ('pinged', 'queued')`, [id, placeId],
      );
      for (const key of keys) await recordStock(client, placeId, key, true);
      return { status: "held", ...hold };
    }

    const missing = [...new Set(input.missing_salt_keys ?? (keys.length === 1 ? keys : []))].sort();
    if (!missing.length || missing.some((key) => !keys.includes(key))) {
      throw new ApiError(400, "invalid_missing_items");
    }
    await client.query(
      `UPDATE hold_request_targets SET status = 'not_in_stock', answered_at = now()
       WHERE request_id = $1 AND place_id = $2`, [id, placeId],
    );
    for (const key of missing) await recordStock(client, placeId, key, false);
    if (request.offer_rank !== null) {
      const next = await advanceStoreOffer(client, id);
      return { status: "recorded", notifyNext: Boolean(next) };
    }
    await client.query(
      `UPDATE hold_requests SET status = 'not_in_stock' WHERE id = $1 AND NOT EXISTS (
        SELECT 1 FROM hold_request_targets WHERE request_id = $1 AND status <> 'not_in_stock'
      )`, [id],
    );
    return { status: "recorded" };
  });
}

export async function getHold(placeId: string, token: string) {
  if (!tokenPattern.test(token)) throw new ApiError(404, "not_found");
  const { rows: [hold] } = await db().query(
    `SELECT h.token, h.expires_at, h.prescription_search,
            CASE WHEN h.status = 'active' AND h.expires_at <= now() THEN 'expired' ELSE h.status END AS status,
            ${presentItems(heldItems)}
     FROM holds h JOIN hold_requests r ON r.id = h.request_id
     WHERE h.token = $1 AND h.place_id = $2`, [token, placeId],
  );
  if (!hold) throw new ApiError(404, "not_found");
  return hold;
}

export async function collect(placeId: string, token: string) {
  if (!tokenPattern.test(token)) throw new ApiError(404, "not_found");
  const { rows: [hold] } = await db().query(
    `UPDATE holds SET status = 'collected'
     WHERE token = $1 AND place_id = $2 AND status = 'active' AND expires_at > clock_timestamp()
     RETURNING token, status`, [token, placeId],
  );
  if (hold) return hold;
  const existing = await getHold(placeId, token);
  if (existing.status === "collected") return { token, status: "collected" };
  if (existing.status === "unfulfilled") throw new ApiError(409, "hold_unfulfilled");
  throw new ApiError(409, "hold_expired");
}

export async function releaseHold(placeId: string, token: string, codes?: number[]) {
  if (!tokenPattern.test(token)) throw new ApiError(404, "not_found");
  return transaction(async (client) => {
    const { rows: [hold] } = await client.query(
      `SELECT h.request_id, h.prescription_search, r.status AS request_status
       FROM holds h JOIN hold_requests r ON r.id = h.request_id
       WHERE h.token = $1 AND h.place_id = $2 FOR UPDATE OF r`, [token, placeId],
    );
    if (!hold) throw new ApiError(404, "not_found");
    if (hold.prescription_search) {
      const { rows: [current] } = await client.query<{ status: string; open: boolean }>(`SELECT status,
        expires_at > clock_timestamp() AS open FROM holds WHERE token = $1 FOR UPDATE`, [token]);
      if (current.status === "unfulfilled") return { token, status: "unfulfilled" };
      if (current.status === "collected") throw new ApiError(409, "hold_already_collected");
      if (current.status !== "active" || !current.open) throw new ApiError(409, "hold_expired");
      const { rows } = await client.query<{ drug_code: number }>(
        "SELECT drug_code FROM prescription_hold_lines WHERE token = $1", [token]);
      if (codes?.some((code) => !rows.some((line) => line.drug_code === code))) throw new ApiError(400, "invalid_hold_items");
      const released = await client.query<{ drug_code: number }>(`UPDATE prescription_hold_lines
        SET released_at = clock_timestamp(), released_by_store = true
        WHERE token = $1 AND released_at IS NULL AND ($2::int[] IS NULL OR drug_code = ANY($2)) RETURNING drug_code`,
        [token, codes ?? null]);
      const releasedCodes = released.rows.map((line) => line.drug_code);
      if (releasedCodes.length && hold.request_status !== "cancelled") {
        await client.query(`UPDATE prescription_searches SET
          queued_recovery_codes = ARRAY(SELECT DISTINCT code FROM unnest(queued_recovery_codes || $2::int[]) AS c(code)),
          advance_at = clock_timestamp() WHERE request_id = $1`, [hold.request_id, releasedCodes]);
      }
      const remaining = await client.query("SELECT 1 FROM prescription_hold_lines WHERE token = $1 AND released_at IS NULL LIMIT 1", [token]);
      if (remaining.rowCount) return { token, status: "active", released_codes: releasedCodes };
      await client.query("UPDATE holds SET status = 'unfulfilled' WHERE token = $1", [token]);
      return { token, status: "unfulfilled" };
    }
    if (codes) throw new ApiError(400, "invalid_hold_items");
    const result = await client.query(
      `UPDATE holds SET status = 'unfulfilled'
       WHERE token = $1 AND place_id = $2 AND status = 'active' AND expires_at > clock_timestamp()`, [token, placeId],
    );
    if (result.rowCount) {
      await client.query("UPDATE hold_requests SET status = 'unfulfilled' WHERE id = $1", [hold.request_id]);
      return { token, status: "unfulfilled" };
    }
    // Collection can race with this update without changing the request row.
    const { rows: [current] } = await client.query("SELECT status FROM holds WHERE token = $1", [token]);
    if (current.status === "unfulfilled") return { token, status: "unfulfilled" };
    if (current.status === "collected") throw new ApiError(409, "hold_already_collected");
    throw new ApiError(409, "hold_expired");
  });
}

export async function setStock(placeId: string, input: z.infer<typeof stockInput>) {
  return transaction(async (client) => {
    const result = await client.query("SELECT 1 FROM ja_products WHERE salt_key = $1 LIMIT 1", [input.salt_key]);
    if (!result.rowCount) throw new ApiError(404, "not_found");
    await recordStock(client, placeId, input.salt_key, input.in_stock);
    return { status: "recorded" };
  });
}
