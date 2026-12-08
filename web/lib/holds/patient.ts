import { db, transaction } from "@/lib/store/db";
import { advanceStoreOffer, offerSeconds } from "@/lib/store/store-offers";
import { dispatchStorePush, pushConfig } from "@/lib/store/store-push";
import { hashDeviceId } from "@/lib/voice/quota";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TOKEN_RE = /^DK-[ACDEFGHJKMNPQRTUVWXY34679]{4}$/;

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
       WHERE id = $1 AND user_hash = $2
         AND NOT EXISTS (SELECT 1 FROM prescription_searches s WHERE s.request_id = hold_requests.id)`,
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
      `SELECT id FROM hold_requests WHERE id = $1 AND user_hash = $2
         AND NOT EXISTS (SELECT 1 FROM prescription_searches s WHERE s.request_id = hold_requests.id) FOR UPDATE`,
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
     WHERE h.token = $1 AND r.user_hash = $2 AND NOT h.prescription_search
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
