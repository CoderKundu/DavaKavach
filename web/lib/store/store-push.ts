import { sendNotification } from "web-push";
import { ApiError } from "./api";
import { db } from "./db";

export function pushConfig() {
  const { VAPID_SUBJECT: subject, VAPID_PUBLIC_KEY: publicKey, VAPID_PRIVATE_KEY: privateKey } = process.env;
  return subject && publicKey && privateKey ? { subject, publicKey, privateKey } : null;
}

type Delivery = {
  subscription_id: string;
  request_id: string;
  offer_id: string | null;
  deadline_at: Date;
  endpoint: string;
  p256dh: string;
  auth: string;
};

// Patient or retry handlers should call this only after committing the request and targets.
export async function dispatchStorePush(requestId: string) {
  const vapidDetails = pushConfig();
  if (!vapidDetails) throw new ApiError(503, "push_unavailable");
  const { rows: jobs } = await db().query<Delivery>(`
    WITH candidates AS (
      SELECT s.id AS subscription_id, r.id AS request_id, t.offer_id, LEAST(r.deadline_at, t.offer_expires_at) AS deadline_at,
             s.endpoint, s.p256dh, s.auth
      FROM hold_request_targets t
      JOIN hold_requests r ON r.id = t.request_id
      JOIN store_push_subscriptions s ON s.place_id = t.place_id
      LEFT JOIN store_push_deliveries d ON d.request_id = r.id AND d.subscription_id = s.id
      WHERE r.id = $1 AND t.status = 'pinged' AND r.status = 'waiting'
        AND LEAST(r.deadline_at, t.offer_expires_at) > now()
        AND d.sent_at IS NULL AND coalesce(d.attempts, 0) < 3 AND coalesce(d.retry_at, now()) <= now()
      ORDER BY coalesce(d.attempts, 0), s.id LIMIT 24
    ), claims AS (
      INSERT INTO store_push_deliveries (subscription_id, request_id, attempts, retry_at, offer_id)
      SELECT subscription_id, request_id, 1, now() + interval '30 seconds', offer_id FROM candidates
      ORDER BY subscription_id
      ON CONFLICT (subscription_id, request_id) DO UPDATE
        SET attempts = store_push_deliveries.attempts + 1, retry_at = excluded.retry_at
      WHERE store_push_deliveries.offer_id IS NOT DISTINCT FROM excluded.offer_id
        AND store_push_deliveries.sent_at IS NULL AND store_push_deliveries.retry_at <= now()
        AND store_push_deliveries.attempts < 3
      RETURNING subscription_id, request_id
    )
    SELECT candidates.* FROM candidates JOIN claims USING (subscription_id, request_id)
  `, [requestId]);

  const outcomes = await Promise.allSettled(jobs.map(async (job) => {
    const ttl = Math.floor((job.deadline_at.getTime() - Date.now()) / 1000);
    if (ttl <= 0) return "expired";
    try {
      await sendNotification(
        { endpoint: job.endpoint, keys: { p256dh: job.p256dh, auth: job.auth } },
        JSON.stringify({ id: job.request_id }),
        { TTL: ttl, urgency: "high", topic: job.request_id.replaceAll("-", ""), timeout: 6000, vapidDetails },
      );
    } catch (error) {
      const code = (error as { statusCode?: number })?.statusCode;
      if (code === 404 || code === 410) {
        await db().query("DELETE FROM store_push_subscriptions WHERE id=$1", [job.subscription_id]);
        return "expired";
      }
      console.error("Store push delivery failed", code ?? "transport error");
      return "failed";
    }
    await db().query(
      "UPDATE store_push_deliveries SET sent_at = now() WHERE subscription_id=$1 AND request_id=$2 AND offer_id IS NOT DISTINCT FROM $3::uuid",
      [job.subscription_id, job.request_id, job.offer_id],
    );
    return "sent";
  }));
  return {
    attempted: jobs.length,
    sent: outcomes.filter((result) => result.status === "fulfilled" && result.value === "sent").length,
    failed: outcomes.filter((result) => result.status === "rejected" || result.value === "failed").length,
    expired: outcomes.filter((result) => result.status === "fulfilled" && result.value === "expired").length,
  };
}
