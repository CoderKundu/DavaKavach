import crypto from "node:crypto";

export interface SealedTicketPayload {
  v: 1;
  read_id: string;
  line_no: number;
  kind: "symptom" | "ambiguous" | "hold";
  drug_code?: number;
  salt_key?: string;
  brand_id?: number | null;
  brand_name?: string | null;
  accept_icons?: string[];
  query_label?: string;
  candidates?: Array<{
    salt_key: string;
    brand_id?: number | null;
    brand_name?: string | null;
    accept_icons: string[];
  }>;
  options?: Array<{
    salt_key: string;
    brand_id?: number | null;
    brand_name?: string | null;
  }>;
  exp: number; // unix ms
}

function getTicketKey(): Buffer {
  const raw = process.env.TICKET_KEY;
  if (raw) {
    const b64 = Buffer.from(raw, "base64");
    if (b64.length === 32) return b64;
    return crypto.createHash("sha256").update(raw).digest();
  }
  const fallbackSeed =
    process.env.USER_HASH_SALT || "davakavach-local-dev-ticket-key";
  return crypto.createHash("sha256").update(fallbackSeed).digest();
}

export function sealTicket(
  payload: Omit<SealedTicketPayload, "v" | "exp">,
  ttlMs = 30 * 60 * 1000
): string {
  const full: SealedTicketPayload = {
    ...payload,
    v: 1,
    exp: Date.now() + ttlMs,
  };
  const key = getTicketKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const enc = Buffer.concat([
    cipher.update(JSON.stringify(full), "utf8"),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, enc]).toString("base64url");
}

export type OpenTicketResult =
  | { ok: true; payload: SealedTicketPayload }
  | { ok: false; reason: "expired" | "invalid" };

export function openTicket(token: string): OpenTicketResult {
  try {
    const raw = Buffer.from(token, "base64url");
    if (raw.length < 29) return { ok: false, reason: "invalid" };
    const iv = raw.subarray(0, 12);
    const tag = raw.subarray(12, 28);
    const enc = raw.subarray(28);
    const key = getTicketKey();
    const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAuthTag(tag);
    const dec = Buffer.concat([decipher.update(enc), decipher.final()]).toString(
      "utf8"
    );
    const payload = JSON.parse(dec) as SealedTicketPayload;
    if (payload.v !== 1 || typeof payload.exp !== "number") {
      return { ok: false, reason: "invalid" };
    }
    if (Date.now() > payload.exp) {
      return { ok: false, reason: "expired" };
    }
    return { ok: true, payload };
  } catch {
    return { ok: false, reason: "invalid" };
  }
}
