import { z } from "zod";
import { GeoOrigin, resolveOrigin } from "@/lib/places";
import { db, transaction } from "@/lib/store/db";
import {
  advanceStoreOffer,
  maxOfferStores,
  offerSeconds,
  queueStoreOffers,
} from "@/lib/store/store-offers";
import { dispatchStorePush, pushConfig } from "@/lib/store/store-push";
import { hashDeviceId } from "@/lib/voice/quota";

const HOLD_CAP = Number(process.env.HOLD_CAP || 2);
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TOKEN_RE = /^DK-[ACDEFGHJKMNPQRTUVWXY34679]{4}$/;

export const HoldItemInputSchema = z.object({
  salt_key: z.string().trim().min(1).max(300),
  drug_code: z.number().int().positive(),
  qty_packs: z.number().int().min(1).max(5).default(1),
});

export const CreateHoldRequestSchema = z.object({
  device_id: z.string().trim().min(1).max(120),
  items: z.array(HoldItemInputSchema).min(1).max(5),
  origin: z
    .object({
      lat: z.number().min(-90).max(90),
      lon: z.number().min(-180).max(180),
      accuracy_m: z.number().nullable().optional(),
    })
    .nullable()
    .optional(),
  pincode: z.string().max(10).nullable().optional(),
  place_ids: z.array(z.number().int().positive()).max(4).optional(),
  exclude_place_ids: z.array(z.number().int().positive()).max(20).optional(),
});

export class HoldServiceError extends Error {
  constructor(
    public readonly status: number,
    public readonly code:
      | "bad_request"
      | "not_found"
      | "hold_limit"
      | "hold_not_allowed",
    public readonly message_en: string,
    public readonly message_hi: string
  ) {
    super(message_en);
  }
}

export interface HoldTargetView {
  offer_rank: number;
  place_id: number;
  code: string | null;
  name: string;
  address: string | null;
  district: string | null;
  phone: string | null;
  distance_km: number | null;
  directions_url: string;
  is_demo: boolean;
  status: string;
  seconds_left: number | null;
}

export type HoldRoutingMode = "single_basket" | "sequenced_multi_med";

export interface HoldTokenCard {
  token: string;
  routing_mode: HoldRoutingMode;
  parent_request_id: string;
  split_index: number | null;
  split_total: number | null;
  status: string;
  expires_at: string;
  store: {
    place_id: number;
    code: string | null;
    name: string;
    address: string | null;
    district: string | null;
    phone: string | null;
    directions_url: string;
    is_demo: boolean;
  };
  items: Array<{
    salt_key: string;
    drug_code: number;
    generic_name: string;
    qty_packs: number;
    mrp: number | null;
  }>;
  notes: Array<{ en: string; hi: string }>;
  voice_hi: string;
}

export interface PatientHoldRequestView {
  request_id: string;
  routing_mode: HoldRoutingMode;
  status: string;
  deadline_at: string;
  offer_seconds: number;
  poll_every_s: number;
  skipped_oos_count?: number;
  targets: HoldTargetView[];
  hold: HoldTokenCard | null;
  // Upgrade path for sequenced multi-medicine routing (partial splits across stores)
  child_holds?: HoldTokenCard[];
}

function buildTokenVoiceHi(token: string, storeName: string): string {
  const spaced = token.replace("-", " ").split("").join(" ");
  return `आपकी दवा ${storeName} पर दो घंटे के लिए रखी गई है। आपका टोकन नंबर है ${spaced}।`;
}

/**
 * Creates a patient hold request and queues up to 4 nearest eligible Kendras
 * using Pranjal's 20-second sequential store offer queue (`queueStoreOffers`).
 *
 * Caching policy enforced here:
 * - Explicit `in_stock = false` in `stock_answers` (within 6h TTL) -> auto-skipped.
 * - Missed/timed-out stores -> NOT in `stock_answers`, so they are re-pinged normally.
 * - Explicit `in_stock = true` -> NEVER auto-approved; always pings store live.
 */
export async function createPatientHoldRequest(
  input: z.infer<typeof CreateHoldRequestSchema>
): Promise<PatientHoldRequestView> {
  const userHash = hashDeviceId(input.device_id);
  const resolved = await resolveOrigin({
    origin: input.origin as GeoOrigin | null | undefined,
    pincode: input.pincode,
  });
  if (!resolved.ok) {
    throw new HoldServiceError(
      404,
      "not_found",
      "Pincode not found in Uttar Pradesh directory.",
      "यह पिनकोड उत्तर प्रदेश सूची में नहीं मिला।"
    );
  }

  const { lat, lon } = resolved;
  const saltKeys = [...new Set(input.items.map((i) => i.salt_key))];
  const excludeIds = input.exclude_place_ids || [];

  return transaction(async (client) => {
    // 1) Validate every item is L2-eligible, unlocked, and non-Schedule X
    for (const item of input.items) {
      const { rows } = await client.query<{
        high_risk: boolean | null;
        rx_schedule: string | null;
        has_ja: boolean;
      }>(
        `SELECT m.high_risk, m.rx_schedule,
                EXISTS (
                  SELECT 1 FROM ja_products j
                  WHERE j.salt_key = m.salt_key
                    AND j.drug_code = $2
                ) AS has_ja
         FROM medicine_options m
         WHERE m.salt_key = $1
         LIMIT 1`,
        [item.salt_key, item.drug_code]
      );
      const row = rows[0];
      if (!row || !row.has_ja || row.high_risk || row.rx_schedule === "X") {
        throw new HoldServiceError(
          409,
          "hold_not_allowed",
          `Medicine "${item.salt_key}" is locked or not eligible for Jan Aushadhi hold.`,
          `"${item.salt_key}" दवा को होल्ड नहीं किया जा सकता (सुरक्षा लॉक या जन औषधि में अनुपलब्ध)।`
        );
      }
    }

    // 2) Enforce per-device cap (active holds + waiting requests < HOLD_CAP)
    const { rows: capRows } = await client.query<{ active_count: number }>(
      `SELECT (
         (SELECT count(*)::int FROM hold_requests
          WHERE user_hash = $1 AND status = 'waiting' AND deadline_at > now())
         +
         (SELECT count(*)::int FROM holds h
          JOIN hold_requests r ON r.id = h.request_id
          WHERE r.user_hash = $1 AND h.status = 'active' AND h.expires_at > now())
       ) AS active_count`,
      [userHash]
    );
    if ((capRows[0]?.active_count || 0) >= HOLD_CAP) {
      throw new HoldServiceError(
        409,
        "hold_limit",
        `You already have ${HOLD_CAP} active holds or requests. Cancel one before starting a new hold.`,
        `आपके पास पहले से ${HOLD_CAP} सक्रिय होल्ड हैं। नया होल्ड बनाने से पहले एक को रद्द करें।`
      );
    }

    // 3) Count how many nearby Kendras are currently skipped due to active 6-hour OOS cache
    const { rows: oosRows } = await client.query<{ place_id: string }>(
      `SELECT DISTINCT place_id::text AS place_id
       FROM stock_answers
       WHERE salt_key = ANY($1::text[])
         AND in_stock = false
         AND expires_at > now()`,
      [saltKeys]
    );
    const oosPlaceIds = oosRows.map((r) => Number(r.place_id));
    const combinedExclude = Array.from(new Set([...excludeIds, ...oosPlaceIds]));

    // 4) Pick up to 4 nearest hold-accepting Kendras (excluding OOS-cached & excluded stores)
    let rankedPlaces: Array<{
      id: string;
      code: string | null;
      name: string;
      address: string | null;
      district: string | null;
      phone: string | null;
      directions_url: string;
      is_demo: boolean;
      dist_m: number;
    }> = [];

    if (input.place_ids && input.place_ids.length > 0) {
      const filteredExplicit = input.place_ids.filter(
        (pid) => !combinedExclude.includes(pid)
      );
      if (filteredExplicit.length > 0) {
        const { rows } = await client.query(
          `SELECT p.id::text AS id, p.code, p.name, p.address, p.district, p.phone,
                  pd.directions_url, p.is_demo,
                  ST_Distance(p.location, ST_SetSRID(ST_MakePoint($2, $1), 4326)::geography) AS dist_m
           FROM places p
           JOIN place_directions pd ON pd.id = p.id
           WHERE p.id = ANY($3::bigint[])
             AND p.type = 'ja_kendra'
             AND p.accepts_holds = true
           ORDER BY array_position($3::bigint[], p.id)
           LIMIT $4`,
          [lat, lon, filteredExplicit, maxOfferStores]
        );
        rankedPlaces = rows;
      }
    }

    if (rankedPlaces.length === 0) {
      // Auto-select nearest 4 hold-accepting Kendras within 25 km (prefer exact_location & demo store nearby)
      const { rows } = await client.query(
        `SELECT p.id::text AS id, p.code, p.name, p.address, p.district, p.phone,
                pd.directions_url, p.is_demo,
                ST_Distance(p.location, ST_SetSRID(ST_MakePoint($2, $1), 4326)::geography) AS dist_m
         FROM places p
         JOIN place_directions pd ON pd.id = p.id
         WHERE p.type = 'ja_kendra'
           AND p.accepts_holds = true
           AND pd.exact_location = true
           AND (cardinality($3::bigint[]) = 0 OR p.id <> ALL($3::bigint[]))
           AND ST_DWithin(p.location, ST_SetSRID(ST_MakePoint($2, $1), 4326)::geography, 25000)
         ORDER BY p.location <-> ST_SetSRID(ST_MakePoint($2, $1), 4326)::geography
         LIMIT $4`,
        [lat, lon, combinedExclude, maxOfferStores]
      );
      rankedPlaces = rows;
    }

    if (rankedPlaces.length === 0) {
      throw new HoldServiceError(
        404,
        "not_found",
        "No available Jan Aushadhi Kendras found nearby (all nearby stores are either out of stock or already tried).",
        "पास में कोई उपलब्ध जन औषधि केंद्र नहीं मिला (सभी नज़दीकी केंद्रों में स्टॉक नहीं है या जाँचे जा चुके हैं)।"
      );
    }

    // 5) Insert hold_requests and enqueue up to 4 ranked stores (20s each via Pranjal's queueStoreOffers)
    const { rows: reqRows } = await client.query<{
      id: string;
      status: string;
      deadline_at: Date;
    }>(
      `INSERT INTO hold_requests (user_hash, items, status, deadline_at)
       VALUES ($1, $2::jsonb, 'waiting', now() + interval '5 minutes')
       RETURNING id, status, deadline_at`,
      [userHash, JSON.stringify(input.items)]
    );
    const created = reqRows[0];

    await queueStoreOffers(
      client,
      created.id,
      rankedPlaces.map((p) => p.id)
    );

    const targets: HoldTargetView[] = rankedPlaces.map((p, idx) => ({
      offer_rank: idx + 1,
      place_id: Number(p.id),
      code: p.code,
      name: p.name,
      address: p.address,
      district: p.district,
      phone: p.phone,
      distance_km: Math.round((Number(p.dist_m) / 1000) * 100) / 100,
      directions_url: p.directions_url,
      is_demo: Boolean(p.is_demo),
      status: idx === 0 ? "pinged" : "queued",
      seconds_left: idx === 0 ? offerSeconds : null,
    }));

    return {
      request_id: created.id,
      routing_mode: "single_basket",
      status: created.status,
      deadline_at: created.deadline_at.toISOString(),
      offer_seconds: offerSeconds,
      poll_every_s: 2,
      skipped_oos_count: oosPlaceIds.length,
      targets,
      hold: null,
    };
  });
}

async function loadHoldCardForRequest(
  requestId: string
): Promise<HoldTokenCard | null> {
  const { rows } = await db().query<{
    token: string;
    status: string;
    expires_at: Date;
    place_id: string;
    code: string | null;
    name: string;
    address: string | null;
    district: string | null;
    phone: string | null;
    directions_url: string;
    is_demo: boolean;
    items: Array<{
      salt_key: string;
      drug_code: number;
      generic_name: string;
      qty_packs: number;
      mrp: number | null;
    }>;
    prescription_required: boolean;
  }>(
    `SELECT h.token,
            CASE WHEN h.status = 'active' AND h.expires_at <= now() THEN 'expired' ELSE h.status END AS status,
            h.expires_at,
            p.id::text AS place_id, p.code, p.name, p.address, p.district, p.phone,
            pd.directions_url, p.is_demo,
            (
              SELECT jsonb_agg(jsonb_build_object(
                'salt_key', item->>'salt_key',
                'drug_code', (item->>'drug_code')::int,
                'qty_packs', (item->>'qty_packs')::int,
                'generic_name', coalesce(j.generic_name, item->>'salt_key'),
                'mrp', j.mrp
              ) ORDER BY pos)
              FROM jsonb_array_elements(r.items) WITH ORDINALITY AS i(item, pos)
              LEFT JOIN ja_products j ON j.drug_code::text = item->>'drug_code' AND j.salt_key = item->>'salt_key'
            ) AS items,
            EXISTS (
              SELECT 1 FROM jsonb_array_elements(r.items) AS i(item)
              JOIN ja_products j ON j.drug_code::text = i.item->>'drug_code' AND j.salt_key = i.item->>'salt_key'
              JOIN rx_schedule rx ON rx.salt = ANY(j.salts) AND rx.schedule IN ('H', 'H1')
            ) AS prescription_required
     FROM holds h
     JOIN hold_requests r ON r.id = h.request_id
     JOIN places p ON p.id = h.place_id
     JOIN place_directions pd ON pd.id = p.id
     WHERE h.request_id = $1
     ORDER BY h.created_at DESC
     LIMIT 1`,
    [requestId]
  );

  const row = rows[0];
  if (!row) return null;

  const notes: Array<{ en: string; hi: string }> = [];
  if (row.prescription_required) {
    notes.push({
      en: "Bring your original doctor prescription (Schedule H/H1 medicine).",
      hi: "कृपया डॉक्टर की असली पर्ची साथ ले जाएँ (शेड्यूल H/H1 दवा)।",
    });
  }

  return {
    token: row.token,
    routing_mode: "single_basket",
    parent_request_id: requestId,
    split_index: null,
    split_total: null,
    status: row.status,
    expires_at: row.expires_at.toISOString(),
    store: {
      place_id: Number(row.place_id),
      code: row.code,
      name: row.name,
      address: row.address,
      district: row.district,
      phone: row.phone,
      directions_url: row.directions_url,
      is_demo: Boolean(row.is_demo),
    },
    items: row.items || [],
    notes,
    voice_hi: buildTokenVoiceHi(row.token, row.name),
  };
}

/**
 * Polled every 2s by the patient UI.
 * Lazily advances expired 20-second store offers via `advanceStoreOffer` so
 * the cascade works reliably even without a persistent background worker.
 */
export async function getPatientHoldRequest(params: {
  requestId: string;
  deviceId: string;
}): Promise<PatientHoldRequestView> {
  if (!UUID_RE.test(params.requestId)) {
    throw new HoldServiceError(
      404,
      "not_found",
      "Hold request not found.",
      "होल्ड अनुरोध नहीं मिला।"
    );
  }

  const userHash = hashDeviceId(params.deviceId);

  const state = await transaction(async (client) => {
    const { rows: reqRows } = await client.query<{
      id: string;
      status: string;
      deadline_at: Date;
    }>(
      `SELECT id, status, deadline_at
       FROM hold_requests
       WHERE id = $1 AND user_hash = $2`,
      [params.requestId, userHash]
    );

    if (!reqRows[0]) {
      throw new HoldServiceError(
        404,
        "not_found",
        "Hold request not found.",
        "होल्ड अनुरोध नहीं मिला।"
      );
    }

    let promotedOffer = false;
    if (reqRows[0].status === "waiting") {
      const { rows: beforePing } = await client.query<{ place_id: string }>(
        `SELECT place_id::text AS place_id FROM hold_request_targets
         WHERE request_id = $1 AND status = 'pinged' LIMIT 1`,
        [params.requestId]
      );
      const nextOffer = await advanceStoreOffer(client, params.requestId);
      if (nextOffer && nextOffer.place_id !== beforePing[0]?.place_id) {
        promotedOffer = true;
      }
    }

    const { rows: updatedReq } = await client.query<{
      id: string;
      status: string;
      deadline_at: Date;
    }>(
      `SELECT id, status, deadline_at FROM hold_requests WHERE id = $1`,
      [params.requestId]
    );

    const { rows: targetRows } = await client.query<{
      offer_rank: number;
      place_id: string;
      code: string | null;
      name: string;
      address: string | null;
      district: string | null;
      phone: string | null;
      directions_url: string;
      is_demo: boolean;
      status: string;
      seconds_left: number | null;
    }>(
      `SELECT coalesce(t.offer_rank, 1)::int AS offer_rank,
              p.id::text AS place_id, p.code, p.name, p.address, p.district, p.phone,
              pd.directions_url, p.is_demo, t.status,
              CASE
                WHEN t.status = 'pinged' AND t.offer_expires_at IS NOT NULL
                THEN GREATEST(0, ceil(extract(epoch FROM LEAST(t.offer_expires_at, r.deadline_at) - clock_timestamp()))::int)
                ELSE NULL
              END AS seconds_left
       FROM hold_request_targets t
       JOIN hold_requests r ON r.id = t.request_id
       JOIN places p ON p.id = t.place_id
       JOIN place_directions pd ON pd.id = p.id
       WHERE t.request_id = $1
       ORDER BY t.offer_rank NULLS LAST, t.place_id`,
      [params.requestId]
    );

    return { req: updatedReq[0], targets: targetRows, promotedOffer };
  });

  // 3-line fallback for Vercel Hobby 60s limit: if polling promoted a new store, fire push right now
  if (state.promotedOffer && pushConfig()) {
    void dispatchStorePush(params.requestId).catch(() => {});
  }

  const hold =
    state.req.status === "held" || state.req.status === "unfulfilled"
      ? await loadHoldCardForRequest(params.requestId)
      : null;

  return {
    request_id: state.req.id,
    routing_mode: "single_basket",
    status: state.req.status,
    deadline_at: state.req.deadline_at.toISOString(),
    offer_seconds: offerSeconds,
    poll_every_s: 2,
    targets: state.targets.map((t) => ({
      offer_rank: t.offer_rank,
      place_id: Number(t.place_id),
      code: t.code,
      name: t.name,
      address: t.address,
      district: t.district,
      phone: t.phone,
      distance_km: null,
      directions_url: t.directions_url,
      is_demo: Boolean(t.is_demo),
      status: t.status,
      seconds_left: t.seconds_left,
    })),
    hold,
  };
}

export async function cancelPatientHoldRequest(params: {
  requestId: string;
  deviceId: string;
}): Promise<{ status: "cancelled" }> {
  if (!UUID_RE.test(params.requestId)) {
    throw new HoldServiceError(
      404,
      "not_found",
      "Hold request not found.",
      "होल्ड अनुरोध नहीं मिला।"
    );
  }
  const userHash = hashDeviceId(params.deviceId);
  return transaction(async (client) => {
    const { rows } = await client.query<{ id: string }>(
      `SELECT id FROM hold_requests WHERE id = $1 AND user_hash = $2 FOR UPDATE`,
      [params.requestId, userHash]
    );
    if (!rows[0]) {
      throw new HoldServiceError(
        404,
        "not_found",
        "Hold request not found.",
        "होल्ड अनुरोध नहीं मिला।"
      );
    }
    await client.query(
      `UPDATE hold_requests SET status = 'cancelled'
       WHERE id = $1 AND status IN ('waiting', 'held')`,
      [params.requestId]
    );
    await client.query(
      `UPDATE hold_request_targets SET status = 'cancelled'
       WHERE request_id = $1 AND status IN ('pinged', 'queued')`,
      [params.requestId]
    );
    await client.query(
      `UPDATE holds SET status = 'expired'
       WHERE request_id = $1 AND status = 'active'`,
      [params.requestId]
    );
    return { status: "cancelled" };
  });
}

export async function getPatientHoldByToken(params: {
  token: string;
  deviceId: string;
}): Promise<HoldTokenCard> {
  if (!TOKEN_RE.test(params.token)) {
    throw new HoldServiceError(
      404,
      "not_found",
      "Hold token not found.",
      "होल्ड टोकन नहीं मिला।"
    );
  }
  const userHash = hashDeviceId(params.deviceId);
  const { rows } = await db().query<{ request_id: string }>(
    `SELECT h.request_id
     FROM holds h
     JOIN hold_requests r ON r.id = h.request_id
     WHERE h.token = $1 AND r.user_hash = $2
     LIMIT 1`,
    [params.token, userHash]
  );
  if (!rows[0]) {
    throw new HoldServiceError(
      404,
      "not_found",
      "Hold token not found.",
      "होल्ड टोकन नहीं मिला।"
    );
  }
  const card = await loadHoldCardForRequest(rows[0].request_id);
  if (!card) {
    throw new HoldServiceError(
      404,
      "not_found",
      "Hold token not found.",
      "होल्ड टोकन नहीं मिला।"
    );
  }
  return card;
}
