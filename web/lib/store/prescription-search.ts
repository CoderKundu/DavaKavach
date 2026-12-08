import { createHmac } from "node:crypto";
import type { PoolClient } from "pg";
import { z } from "zod";
import { openTicket } from "../ticket";
import { ApiError } from "./api";
import { db, transaction } from "./db";
import { issueHold, recordStock } from "./holds";
import { choosePickupPlan, type PharmacyOffer, type PickupAssignment } from "./pickup-plan";
import { dispatchStorePush, pushConfig } from "./store-push";

const radiiKm = [2, 5, 10];
const waveSeconds = 60;
const searchSeconds = waveSeconds * radiiKm.length;
const nearbyFullOfferWindowSeconds = 3;

const location = z.union([
  z.object({ lat: z.number().min(-90).max(90), lon: z.number().min(-180).max(180) }).strict(),
  z.object({ pincode: z.string().regex(/^[1-9]\d{5}$/) }).strict(),
]);
export const searchInput = z.object({
  request_id: z.string().uuid(),
  location,
  items: z.array(z.object({ ticket: z.string().min(1).max(2048), qty_packs: z.number().int().min(1).max(5) })).min(1).max(5),
});
export const searchAction = z.object({
  action: z.enum(["stop", "retry"]),
});
export const availabilityInput = z.object({
  request_id: z.string().uuid(),
  offer_id: z.string().uuid(),
  items: z.array(z.object({ drug_code: z.number().int().positive(), on_hand_packs: z.number().int().min(0).max(100_000) })).min(1).max(5),
});

type Item = { drug_code: number; salt_key: string; qty_packs: number };
type Search = {
  id: string; items: Item[]; status: string; deadline_at: Date; wave: number; attempts: number;
  queued_recovery_codes: number[]; active_recovery_codes: number[];
};
type Target = { status: string; requested_codes: number[]; reported_packs: z.infer<typeof availabilityInput>["items"] | null };

export function patientKey(req: Request) {
  const key = req.headers.get("x-hold-key");
  if (!key || !/^[a-f0-9]{64}$/.test(key)) throw new ApiError(401, "patient_key_required");
  const secret = process.env.USER_HASH_SALT;
  if (!secret || secret.length < 32) throw new ApiError(503, "db_unavailable");
  return createHmac("sha256", secret).update(key).digest("hex");
}

async function lockSearch(client: PoolClient, id: string, owner?: string) {
  const { rows: [search] } = await client.query<Search>(`
    SELECT r.id, r.items, r.status, r.deadline_at, s.wave, s.attempts, s.queued_recovery_codes, s.active_recovery_codes
    FROM hold_requests r JOIN prescription_searches s ON s.request_id = r.id
    WHERE r.id = $1 AND ($2::text IS NULL OR r.user_hash = $2) FOR UPDATE OF r`, [id, owner ?? null]);
  if (!search) throw new ApiError(404, "not_found");
  return search;
}

async function remainingItems(client: PoolClient, search: Search) {
  const { rows } = await client.query<{ drug_code: number; place_id: string }>(`
    SELECT l.drug_code, h.place_id FROM prescription_hold_lines l JOIN holds h ON h.token = l.token
    WHERE l.request_id = $1 AND l.released_at IS NULL
      AND (h.status = 'collected' OR (h.status = 'active' AND h.expires_at > clock_timestamp()))`, [search.id]);
  const held = new Set(rows.map((line) => line.drug_code));
  return {
    remaining: search.items.filter((item) => !held.has(item.drug_code)).map((item) => item.drug_code),
    stops: [...new Set(rows.map((line) => line.place_id))],
  };
}

async function liveOffers(client: PoolClient, id: string) {
  const { rows } = await client.query<PharmacyOffer>(`
    SELECT t.place_id, t.offered_codes AS codes, ST_Distance(p.location, s.origin) AS metres
    FROM hold_request_targets t JOIN places p ON p.id = t.place_id
    JOIN prescription_searches s ON s.request_id = t.request_id
    WHERE t.request_id = $1 AND t.status = 'yes' AND t.availability_expires_at > clock_timestamp()
    ORDER BY t.place_id`, [id]);
  return rows;
}

function isInitialNearbyWave(search: Search) {
  return search.wave === 1 && !search.active_recovery_codes.length;
}

async function nearbyFullOfferDeadline(client: PoolClient, id: string, remaining: number[]) {
  if (!remaining.length) return null;
  // Use the first recorded complete offer so later responses cannot extend the window.
  const { rows: [{ cutoff }] } = await client.query<{ cutoff: Date | null }>(`
    SELECT min(answered_at) + make_interval(secs => $3) AS cutoff
    FROM hold_request_targets WHERE request_id = $1 AND status = 'yes'
      AND availability_expires_at > clock_timestamp() AND offered_codes @> $2::int[]`,
    [id, remaining, nearbyFullOfferWindowSeconds]);
  return cutoff;
}

async function awardPlan(client: PoolClient, search: Search, plan: PickupAssignment[]) {
  await client.query(`UPDATE prescription_hold_lines l SET released_at = clock_timestamp()
    FROM holds h WHERE h.token = l.token AND l.request_id = $1 AND l.released_at IS NULL
      AND h.status = 'active' AND h.expires_at <= clock_timestamp()`, [search.id]);
  for (const assignment of plan) {
    const valid = await client.query(`SELECT 1 FROM hold_request_targets WHERE request_id = $1 AND place_id = $2
      AND status = 'yes' AND availability_expires_at > clock_timestamp() AND offered_codes @> $3::int[]`,
      [search.id, assignment.place_id, assignment.codes]);
    if (!valid.rowCount) continue;
    const { rows: [existing] } = await client.query<{ token: string }>(`
      SELECT token FROM holds WHERE request_id = $1 AND place_id = $2 AND status = 'active'
        AND expires_at > clock_timestamp() ORDER BY expires_at DESC LIMIT 1 FOR UPDATE`, [search.id, assignment.place_id]);
    const { token } = existing ?? await issueHold(client, search.id, assignment.place_id, true);
    await client.query(`INSERT INTO prescription_hold_lines (request_id, token, drug_code, qty_packs)
      SELECT $1, $2, drug_code, qty_packs FROM jsonb_to_recordset($3::jsonb) AS i(drug_code int, qty_packs int)
      WHERE drug_code = ANY($4::int[])`, [search.id, token, JSON.stringify(search.items), assignment.codes]);
  }
}

async function closeWave(client: PoolClient, id: string) {
  // Retain the pharmacy's reply for idempotency, and release any provisional stock
  // allocation once the confirmed lines have taken its place in the transaction.
  await client.query(`UPDATE hold_request_targets SET
      status = CASE WHEN status = 'pinged' THEN 'cancelled' ELSE status END,
      answered_at = coalesce(answered_at, clock_timestamp()), availability_expires_at = NULL
    WHERE request_id = $1 AND (status = 'pinged' OR availability_expires_at IS NOT NULL)`, [id]);
}

async function finish(client: PoolClient, id: string, stopped = false) {
  await client.query(`UPDATE hold_requests r SET status = CASE
      WHEN $2 THEN 'cancelled'
      WHEN EXISTS (SELECT 1 FROM prescription_hold_lines l JOIN holds h ON h.token = l.token
        WHERE l.request_id = r.id AND l.released_at IS NULL
          AND (h.status = 'collected' OR (h.status = 'active' AND h.expires_at > clock_timestamp()))) THEN 'held'
      WHEN EXISTS (SELECT 1 FROM hold_request_targets t WHERE t.request_id = r.id)
       AND NOT EXISTS (SELECT 1 FROM hold_request_targets t WHERE t.request_id = r.id AND t.status <> 'not_in_stock') THEN 'not_in_stock'
      ELSE 'no_answer' END WHERE r.id = $1`, [id, stopped]);
  await client.query(`UPDATE prescription_searches SET active_recovery_codes = '{}',
    queued_recovery_codes = CASE WHEN $2 THEN '{}'::int[] ELSE queued_recovery_codes END WHERE request_id = $1`, [id, stopped]);
}

async function openWave(client: PoolClient, search: Search, wave: number, remaining: number[]) {
  const inserted = await client.query(`
    INSERT INTO hold_request_targets (request_id, place_id, status, offer_id, requested_codes, offer_expires_at)
    SELECT r.id, p.id, 'pinged', gen_random_uuid(), wanted.codes,
           least(r.deadline_at, statement_timestamp() + make_interval(secs => $4))
    FROM hold_requests r JOIN prescription_searches s ON s.request_id = r.id
    JOIN places p ON ST_DWithin(p.location, s.origin, $2)
    CROSS JOIN LATERAL (
      SELECT array_agg(i.drug_code ORDER BY array_position($3::int[], i.drug_code)) AS codes,
             bool_and(a.salt_key IS NOT NULL) AS all_cached_out
      FROM jsonb_to_recordset(r.items) AS i(drug_code int, salt_key text)
      LEFT JOIN stock_answers a ON a.place_id = p.id AND a.salt_key = i.salt_key
        AND NOT a.in_stock AND a.expires_at > statement_timestamp()
      WHERE i.drug_code = ANY($3::int[])
        AND NOT EXISTS (SELECT 1 FROM holds h JOIN prescription_hold_lines l ON l.token = h.token
          WHERE h.request_id = r.id AND h.place_id = p.id AND l.released_by_store AND l.drug_code = i.drug_code)
        AND (NOT $6::boolean OR NOT EXISTS (SELECT 1 FROM prescription_checked_medicines c
          WHERE c.request_id = r.id AND c.place_id = p.id AND c.drug_code = i.drug_code))
    ) wanted
    WHERE r.id = $1 AND r.deadline_at > clock_timestamp()
      AND p.accepts_holds AND p.operator_token IS NOT NULL AND p.operator_pin_hash IS NOT NULL
      AND p.accepting_searches_until > clock_timestamp() AND p.is_demo = $5
      AND NOT EXISTS (SELECT 1 FROM hold_request_targets t WHERE t.request_id = r.id AND t.place_id = p.id)
      AND wanted.codes IS NOT NULL AND NOT wanted.all_cached_out
    ORDER BY p.id`, [search.id, radiiKm[wave - 1] * 1000, remaining, waveSeconds,
    process.env.DEMO_MODE === "1", search.active_recovery_codes.length > 0]);
  if (!inserted.rowCount) return false;
  await client.query(`UPDATE prescription_searches SET wave = $2, offers_sent = offers_sent + $3,
    advance_at = (SELECT min(offer_expires_at) FROM hold_request_targets WHERE request_id = $1 AND status = 'pinged')
    WHERE request_id = $1`, [search.id, wave, inserted.rowCount]);
  return true;
}

async function advanceLocked(client: PoolClient, search: Search) {
  if (search.status !== "waiting") {
    if (search.status !== "cancelled" && search.queued_recovery_codes.length) await startRecovery(client, search);
    return;
  }
  await client.query(`UPDATE hold_request_targets SET status = 'timeout', answered_at = clock_timestamp()
    WHERE request_id = $1 AND status = 'pinged' AND offer_expires_at <= clock_timestamp()`, [search.id]);
  const { remaining: missing, stops } = await remainingItems(client, search);
  const remaining = currentSearchCodes(search, missing);
  const offers = await liveOffers(client, search.id);
  const nearestWave = isInitialNearbyWave(search);

  const { rows: [{ next_deadline }] } = await client.query<{ next_deadline: Date | null }>(
    "SELECT min(offer_expires_at) AS next_deadline FROM hold_request_targets WHERE request_id = $1 AND status = 'pinged'", [search.id]);
  if (remaining.length && next_deadline) {
    if (nearestWave) {
      const cutoff = await nearbyFullOfferDeadline(client, search.id, remaining);
      const scheduled = await client.query(`UPDATE prescription_searches SET advance_at = least($2::timestamptz, $3::timestamptz)
        WHERE request_id = $1 AND ($3::timestamptz IS NULL OR $3::timestamptz > clock_timestamp())`,
        [search.id, next_deadline, cutoff]);
      if (scheduled.rowCount) return;
    } else if (!remaining.every((code) => offers.some((offer) => offer.codes.includes(code)))) {
      await client.query("UPDATE prescription_searches SET advance_at = $2 WHERE request_id = $1", [search.id, next_deadline]);
      return;
    }
  }
  const plan = choosePickupPlan(offers, remaining, stops, nearestWave);
  if (plan.length) await awardPlan(client, search, plan);
  await closeWave(client, search.id);

  const gaps = plan.length ? currentSearchCodes(search, (await remainingItems(client, search)).remaining) : remaining;
  for (let wave = search.wave + 1; gaps.length && wave <= radiiKm.length; wave++) {
    if (await openWave(client, search, wave, gaps)) return;
  }
  await finish(client, search.id);
  if (search.queued_recovery_codes.length) await startRecovery(client, search);
}

function currentSearchCodes(search: Search, missing: number[]) {
  const { active_recovery_codes: active, queued_recovery_codes: queued } = search;
  return missing.filter((code) => (!active.length || active.includes(code)) && !queued.includes(code));
}

async function restartSearch(client: PoolClient, id: string, recoveryCodes: number[]) {
  // Replies and timeouts are completed checks. A store whose offer closed early
  // before it could reply remains eligible for a later replacement search.
  await client.query(`INSERT INTO prescription_checked_medicines (request_id, place_id, drug_code)
    SELECT t.request_id, t.place_id, c.code FROM hold_request_targets t
    CROSS JOIN LATERAL unnest(t.requested_codes) AS c(code)
    WHERE t.request_id = $1 AND t.status IN ('yes', 'not_in_stock', 'timeout')
    ON CONFLICT DO NOTHING`, [id]);
  await client.query("DELETE FROM store_push_deliveries WHERE request_id = $1", [id]);
  await client.query("DELETE FROM hold_request_targets WHERE request_id = $1", [id]);
  await client.query(`UPDATE hold_requests SET status = 'waiting', deadline_at = clock_timestamp() + make_interval(secs => $2)
    WHERE id = $1`, [id, searchSeconds]);
  await client.query(`UPDATE prescription_searches SET wave = 0, advance_at = clock_timestamp(),
    active_recovery_codes = $2, queued_recovery_codes = '{}',
    attempts = attempts + CASE WHEN cardinality($2::int[]) = 0 THEN 1 ELSE 0 END WHERE request_id = $1`, [id, recoveryCodes]);
  await advanceLocked(client, await lockSearch(client, id));
}

async function startRecovery(client: PoolClient, search: Search) {
  const { remaining } = await remainingItems(client, search);
  const releasedItems = search.items.filter((item) => remaining.includes(item.drug_code) &&
    search.queued_recovery_codes.includes(item.drug_code));
  const codes = await eligibleProductCodes(client, releasedItems);
  if (codes.length) await restartSearch(client, search.id, codes);
  else await client.query("UPDATE prescription_searches SET queued_recovery_codes = '{}' WHERE request_id = $1", [search.id]);
}

export async function createSearch(owner: string, input: z.infer<typeof searchInput>) {
  const items = input.items.map(({ ticket, qty_packs }) => {
    const opened = openTicket(ticket);
    if (!opened.ok || opened.payload.kind !== "hold" || !opened.payload.drug_code || !opened.payload.salt_key) {
      throw new ApiError(409, "hold_not_allowed");
    }
    return { drug_code: opened.payload.drug_code, salt_key: opened.payload.salt_key, qty_packs };
  });
  if (new Set(items.map((item) => item.drug_code)).size !== items.length) throw new ApiError(400, "duplicate_medicine");
  return transaction(async (client) => {
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [owner]);
    const prior = await client.query("SELECT user_hash FROM hold_requests WHERE id = $1", [input.request_id]);
    if (prior.rowCount) {
      if (prior.rows[0].user_hash !== owner) throw new ApiError(404, "not_found");
      return input.request_id;
    }
    const { rows: [limits] } = await client.query<{ recent: number; active: number }>(`
      SELECT count(*) FILTER (WHERE r.created_at > now() - interval '1 hour')::int AS recent,
             count(*) FILTER (WHERE (r.status = 'waiting' AND s.advance_at > now() - interval '5 minutes')
               OR EXISTS (SELECT 1 FROM holds h WHERE h.request_id = r.id AND h.status = 'active' AND h.expires_at > now()))::int AS active
      FROM hold_requests r JOIN prescription_searches s ON s.request_id = r.id WHERE r.user_hash = $1`, [owner]);
    if (limits.recent >= 6) throw new ApiError(429, "search_rate_limit");
    if (limits.active >= 2) throw new ApiError(409, "search_limit");

    await validateProducts(client, items);
    const pincode = "pincode" in input.location ? input.location.pincode : null;
    const gps = "lat" in input.location ? input.location : null;
    const { rows: [origin] } = await client.query<{ point: string | null }>(`SELECT CASE WHEN $1::text IS NULL
      THEN ST_SetSRID(ST_MakePoint($2, $3), 4326)::geography
      ELSE (SELECT location FROM pincodes WHERE pincode = $1) END AS point`, [pincode, gps?.lon ?? null, gps?.lat ?? null]);
    if (!origin.point) throw new ApiError(400, "location_unavailable");
    await client.query(`INSERT INTO hold_requests (id, items, user_hash, pincode, deadline_at)
      VALUES ($1, $2, $3, $4, clock_timestamp() + make_interval(secs => $5))`,
      [input.request_id, JSON.stringify(items), owner, pincode, searchSeconds]);
    await client.query("INSERT INTO prescription_searches (request_id, origin) VALUES ($1, $2)", [input.request_id, origin.point]);
    await advanceLocked(client, await lockSearch(client, input.request_id, owner));
    return input.request_id;
  });
}

async function eligibleProductCodes(client: PoolClient, items: Item[]) {
  const { rows } = await client.query<{ drug_code: number }>(`SELECT i.drug_code FROM jsonb_to_recordset($1::jsonb) AS i(drug_code int, salt_key text)
    JOIN ja_products j ON j.drug_code = i.drug_code AND j.salt_key = i.salt_key
    JOIN medicine_options m ON m.salt_key = i.salt_key AND m.cheapest_ja_code = i.drug_code
    WHERE NOT j.banned_fdc AND NOT j.is_surgical AND j.mrp > 0 AND NOT m.high_risk AND m.rx_schedule IS DISTINCT FROM 'X'`,
    [JSON.stringify(items)]);
  return rows.map((row) => row.drug_code);
}

async function validateProducts(client: PoolClient, items: Item[]) {
  if ((await eligibleProductCodes(client, items)).length !== items.length) throw new ApiError(409, "hold_not_allowed");
}

export async function submitAvailability(placeId: string, input: z.infer<typeof availabilityInput>) {
  return transaction(async (client) => {
    const search = await lockSearch(client, input.request_id);
    const { rows: [target] } = await client.query<Target>(`SELECT status, requested_codes, reported_packs
      FROM hold_request_targets WHERE request_id = $1 AND place_id = $2 AND offer_id = $3`,
      [search.id, placeId, input.offer_id]);
    if (!target) throw new ApiError(404, "not_found");
    const reports = input.items.sort((a, b) => a.drug_code - b.drug_code);
    if (target.reported_packs && target.reported_packs.length === reports.length && target.reported_packs.every((report, index) =>
      report.drug_code === reports[index].drug_code && report.on_hand_packs === reports[index].on_hand_packs)) return { status: "recorded" };
    if (search.status !== "waiting" || target.status !== "pinged") throw new ApiError(409, "request_closed");
    const requested = new Set(target.requested_codes);
    if (reports.length !== requested.size || !reports.every((item) => requested.delete(item.drug_code))) {
      throw new ApiError(400, "invalid_hold_items");
    }

    // Serialize stock claims from different patients at the same counter. Positive
    // offers reserve capacity until settlement, expiry or cancellation of the search.
    await client.query("SELECT id FROM places WHERE id = $1 FOR NO KEY UPDATE", [placeId]);
    const { rows: usage } = await client.query<{ drug_code: number; packs: number }>(`
      SELECT drug_code, sum(qty_packs)::int AS packs FROM (
        SELECT item.drug_code, item.qty_packs FROM holds h JOIN hold_requests r ON r.id = h.request_id
        CROSS JOIN LATERAL jsonb_to_recordset(r.items) AS item(drug_code int, qty_packs int)
        WHERE h.place_id = $1 AND h.status = 'active' AND h.expires_at > clock_timestamp() AND NOT h.prescription_search
        UNION ALL
        SELECT l.drug_code, l.qty_packs FROM prescription_hold_lines l JOIN holds h ON h.token = l.token
        WHERE h.place_id = $1 AND h.status = 'active' AND h.expires_at > clock_timestamp() AND l.released_at IS NULL
        UNION ALL
        SELECT item.drug_code, item.qty_packs FROM hold_request_targets t JOIN hold_requests r ON r.id = t.request_id
        CROSS JOIN LATERAL jsonb_to_recordset(r.items) AS item(drug_code int, qty_packs int)
        WHERE t.place_id = $1 AND t.status = 'yes' AND t.availability_expires_at > clock_timestamp()
          AND r.status = 'waiting' AND item.drug_code = ANY(t.offered_codes)
      ) totals WHERE drug_code = ANY($2::int[]) GROUP BY drug_code`, [placeId, target.requested_codes]);
    const used = new Map(usage.map((item) => [item.drug_code, item.packs]));
    const medicines = new Map(search.items.map((item) => [item.drug_code, item]));
    const offered = reports.filter((report) => report.on_hand_packs - (used.get(report.drug_code) ?? 0)
      >= medicines.get(report.drug_code)!.qty_packs).map((report) => report.drug_code);
    const cutoff = isInitialNearbyWave(search)
      ? await nearbyFullOfferDeadline(client, search.id, currentSearchCodes(search, (await remainingItems(client, search)).remaining))
      : null;
    const updated = await client.query(`UPDATE hold_request_targets SET status = $4, offered_codes = $5,
       reported_packs = $6, answered_at = clock_timestamp(), availability_expires_at = $7::timestamptz + interval '5 seconds'
       WHERE request_id = $1 AND place_id = $2 AND offer_id = $3 AND offer_expires_at > clock_timestamp()
         AND $7::timestamptz > clock_timestamp() AND ($8::timestamptz IS NULL OR $8::timestamptz > clock_timestamp())`,
      [search.id, placeId, input.offer_id, offered.length ? "yes" : "not_in_stock", offered, JSON.stringify(reports),
        search.deadline_at, cutoff]);
    if (!updated.rowCount) throw new ApiError(409, "request_closed");
    for (const report of reports) {
      await recordStock(client, placeId, medicines.get(report.drug_code)!.salt_key, report.on_hand_packs > 0);
    }
    await advanceLocked(client, search);
    const award = await client.query<{ token: string }>(`SELECT token FROM holds WHERE request_id = $1 AND place_id = $2
      AND status = 'active' AND expires_at > clock_timestamp() ORDER BY created_at DESC LIMIT 1`, [search.id, placeId]);
    return award.rows[0] ? { status: "held", token: award.rows[0].token } : { status: "recorded", offered_codes: offered };
  });
}

export async function updateSearch(owner: string, id: string, action: z.infer<typeof searchAction>["action"]) {
  return transaction(async (client) => {
    const search = await lockSearch(client, id, owner);
    if (action === "stop") {
      if (search.status === "waiting" || search.queued_recovery_codes.length) {
        await closeWave(client, id);
        await finish(client, id, true);
      }
      return;
    }

    const { remaining } = await remainingItems(client, search);
    if (search.status === "waiting" || !remaining.length) throw new ApiError(409, "request_closed");
    if (search.attempts >= 3) throw new ApiError(429, "search_rate_limit");
    await validateProducts(client, search.items.filter((item) => remaining.includes(item.drug_code)));
    await restartSearch(client, id, []);
  });
}

export async function readSearch(owner: string, id: string) {
  const { rows: [search] } = await db().query(`SELECT r.pincode,
    (s.advance_at <= clock_timestamp() AND (r.status = 'waiting' OR
      (r.status <> 'cancelled' AND cardinality(s.queued_recovery_codes) > 0))) AS due
    FROM hold_requests r JOIN prescription_searches s ON s.request_id = r.id WHERE r.id = $1 AND r.user_hash = $2`, [id, owner]);
  if (!search) throw new ApiError(404, "not_found");
  if (search.due) {
    await transaction(async (client) => advanceLocked(client, await lockSearch(client, id, owner)));
  }
  return transaction(async (client) => {
    const current = await lockSearch(client, id, owner);
    const { rows: holds } = await client.query(`SELECT h.token, h.place_id, p.name, p.address, p.is_demo, h.expires_at,
      CASE WHEN h.status = 'active' AND h.expires_at <= clock_timestamp() THEN 'expired' ELSE h.status END AS status,
      round(ST_Distance(p.location, s.origin))::int AS metres,
      coalesce(jsonb_agg(l.drug_code ORDER BY l.drug_code) FILTER (WHERE l.released_at IS NULL), '[]'::jsonb) AS codes,
      coalesce(jsonb_agg(l.drug_code ORDER BY l.drug_code) FILTER (WHERE l.released_by_store), '[]'::jsonb) AS released_codes
      FROM holds h JOIN places p ON p.id = h.place_id JOIN prescription_searches s ON s.request_id = h.request_id
      JOIN prescription_hold_lines l ON l.token = h.token WHERE h.request_id = $1
      GROUP BY h.token, p.id, s.origin ORDER BY h.created_at`, [id]);
    const { rows: items } = await client.query(`SELECT j.drug_code, j.generic_name, j.unit_size, i.qty_packs,
      EXISTS (SELECT 1 FROM rx_schedule r WHERE r.salt = ANY(j.salts) AND r.schedule IN ('H','H1')) AS prescription_required
      FROM jsonb_to_recordset($1::jsonb) AS i(drug_code int, qty_packs int)
      JOIN ja_products j ON j.drug_code = i.drug_code ORDER BY j.drug_code`, [JSON.stringify(current.items)]);
    return { id, status: current.status, radius_km: radiiKm[current.wave - 1] ?? 10, deadline_at: current.deadline_at,
      items, holds, can_retry: current.attempts < 3, queued_recovery_codes: current.queued_recovery_codes,
      active_recovery_codes: current.active_recovery_codes,
      approximate_location: Boolean(search.pincode) };
  });
}

export async function notifySearch(id: string) {
  if (pushConfig()) await dispatchStorePush(id).catch(() => console.error("Prescribed medicine search push failed"));
}

export async function runSearchTick() {
  const { rows: due } = await db().query<{ id: string }>(`SELECT r.id FROM prescription_searches s
    JOIN hold_requests r ON r.id = s.request_id WHERE s.advance_at <= clock_timestamp()
      AND (r.status = 'waiting' OR (r.status <> 'cancelled' AND cardinality(s.queued_recovery_codes) > 0))
    ORDER BY s.advance_at LIMIT 24`);
  for (const { id } of due) {
    try {
      await transaction(async (client) => advanceLocked(client, await lockSearch(client, id)));
    } catch (error) {
      console.error("Could not advance prescription search", error instanceof Error ? error.name : "Unknown error");
    }
  }
  if (!pushConfig()) return;
  const { rows: dispatch } = await db().query<{ request_id: string }>(`SELECT t.request_id
    FROM hold_request_targets t JOIN hold_requests r ON r.id = t.request_id
    JOIN store_push_subscriptions s ON s.place_id = t.place_id
    LEFT JOIN store_push_deliveries d ON d.request_id = t.request_id AND d.subscription_id = s.id
    WHERE t.offer_id IS NOT NULL AND t.status = 'pinged' AND r.status = 'waiting'
      AND t.offer_expires_at > now() AND r.deadline_at > now() AND d.sent_at IS NULL
      AND coalesce(d.attempts, 0) < 3 AND coalesce(d.retry_at, now()) <= now()
    GROUP BY t.request_id ORDER BY min(t.offer_expires_at), t.request_id LIMIT 24`);
  for (let i = 0; i < dispatch.length; i += 4) {
    await Promise.all(dispatch.slice(i, i + 4).map(({ request_id }) => notifySearch(request_id)));
  }
}
