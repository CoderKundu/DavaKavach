import { setTimeout as wait } from "node:timers/promises";
import type { PoolClient } from "pg";
import { transaction } from "./db";
import { dispatchStorePush, pushConfig } from "./store-push";

export const offerSeconds = 20;
export const maxOfferStores = 3;
type Offer = { place_id: string; offer_expires_at: Date };

export async function queueStoreOffers(client: PoolClient, requestId: string, places: string[]) {
  if (!places.length || places.length > maxOfferStores || new Set(places).size !== places.length) {
    throw new Error("A hold requires up to three distinct stores in offer order");
  }
  await client.query(
    `INSERT INTO hold_request_targets (request_id, place_id, offer_rank, status)
     SELECT $1, place_id, rank, 'queued' FROM unnest($2::bigint[]) WITH ORDINALITY AS t(place_id, rank)`,
    [requestId, places],
  );
  await advanceStoreOffer(client, requestId);
}

export async function advanceStoreOffer(client: PoolClient, requestId: string): Promise<Offer | null> {
  const { rows: [request] } = await client.query<{ status: string; deadline_at: Date }>(
    "SELECT status, deadline_at FROM hold_requests WHERE id = $1 FOR UPDATE", [requestId],
  );
  if (!request || request.status !== "waiting") return null;
  const { rows: [current] } = await client.query<Offer>(
    `SELECT place_id, offer_expires_at FROM hold_request_targets
     WHERE request_id = $1 AND offer_rank IS NOT NULL AND status = 'pinged'
       AND LEAST(offer_expires_at, $2) > clock_timestamp()`, [requestId, request.deadline_at],
  );
  if (current) return current;

  await client.query(
    `UPDATE hold_request_targets SET status = 'timeout', answered_at = clock_timestamp()
     WHERE request_id = $1 AND offer_rank IS NOT NULL AND status = 'pinged'`, [requestId],
  );
  const { rows: [next] } = await client.query<Offer>(
    `UPDATE hold_request_targets SET status = 'pinged',
       offer_expires_at = LEAST(clock_timestamp() + $3 * interval '1 second', $2)
     WHERE request_id = $1 AND place_id = (
       SELECT place_id FROM hold_request_targets WHERE request_id = $1 AND status = 'queued'
       ORDER BY offer_rank LIMIT 1
     ) AND $2 > clock_timestamp()
     RETURNING place_id, offer_expires_at`, [requestId, request.deadline_at, offerSeconds],
  );
  if (next) return next;
  await client.query("UPDATE hold_request_targets SET status = 'cancelled' WHERE request_id = $1 AND status = 'queued'", [requestId]);
  await client.query(
    `UPDATE hold_requests SET status = CASE WHEN EXISTS (
       SELECT 1 FROM hold_request_targets WHERE request_id = $1 AND status IN ('timeout', 'cancelled')
     ) THEN 'no_answer' ELSE 'not_in_stock' END
     WHERE id = $1 AND EXISTS (
       SELECT 1 FROM hold_request_targets WHERE request_id = $1 AND offer_rank IS NOT NULL
     )`, [requestId],
  );
  return null;
}

// Run from a Vercel after() task after the request and ranked targets commit.
export async function runStoreOffers(requestId: string, alreadyNotified?: string | null) {
  const stop = Date.now() + (maxOfferStores * offerSeconds + 10) * 1000;
  let notified = alreadyNotified;
  try {
    while (Date.now() < stop) {
      const offer = await transaction((client) => advanceStoreOffer(client, requestId));
      if (!offer) return;
      if (offer.place_id !== notified && pushConfig()) {
        notified = offer.place_id;
        await dispatchStorePush(requestId).catch((error) => {
          console.error("Store offer push failed", error instanceof Error ? error.name : "Unknown error");
        });
      }
      await wait(Math.max(50, Math.min(offerSeconds * 1000, offer.offer_expires_at.getTime() - Date.now())));
    }
  } catch (error) {
    console.error("Store offer handoff failed", error instanceof Error ? error.name : "Unknown error");
  }
}
