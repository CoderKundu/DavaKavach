import { createHmac, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { ApiError } from "./api";
import { transaction } from "./db";

const cookie = "dk_store";
const sessionSeconds = 12 * 60 * 60;
const cost = 16384;
const credentials = z.object({
  operator_token: z.string().regex(/^[a-f0-9]{64}$/),
  store_uid: z.string().trim().min(1).max(32),
});
const pin = z.string().regex(/^\d{4}$/);
export const setupInput = credentials.extend({ new_pin: pin });
export const loginInput = credentials.extend({ pin });

function hashPin(value: string) {
  const salt = randomBytes(16).toString("hex");
  return `scrypt$${cost}$${salt}$${scryptSync(value, salt, 32, { N: cost }).toString("hex")}`;
}

function checkPin(value: string, stored: string | null) {
  const match = stored?.match(/^scrypt\$16384\$([a-f0-9]{32})\$([a-f0-9]{64})$/);
  return !!match && timingSafeEqual(
    scryptSync(value, match[1], 32, { N: cost }), Buffer.from(match[2], "hex"),
  );
}

function sign(payload: string) {
  const key = process.env.STORE_SESSION_KEY;
  if (!key || key.length < 32) throw new Error("STORE_SESSION_KEY is required");
  return createHmac("sha256", key).update(payload).digest();
}

const sessionSchema = z.object({
  place_id: z.string().regex(/^[1-9]\d{0,18}$/),
  iat: z.number().int(),
  exp: z.number().int(),
});

export function storeId(req: NextRequest) {
  const value = req.cookies.get(cookie)?.value;
  if (!value || !/^[\w-]{1,512}\.[\w-]{43}$/.test(value)) {
    throw new ApiError(401, "store_auth_required");
  }
  const [payload, mac] = value.split(".");
  const supplied = Buffer.from(mac, "base64url");
  if (!timingSafeEqual(sign(payload), supplied)) throw new ApiError(401, "store_auth_required");

  const session = sessionSchema.safeParse(JSON.parse(Buffer.from(payload, "base64url").toString()));
  if (!session.success || session.data.exp <= Date.now() / 1000) {
    throw new ApiError(401, "store_auth_required");
  }
  return session.data.place_id;
}

export function setSession(req: NextRequest, res: NextResponse, placeId?: string) {
  const iat = Math.floor(Date.now() / 1000);
  const payload = Buffer.from(JSON.stringify({ place_id: placeId, iat, exp: iat + sessionSeconds })).toString("base64url");
  res.cookies.set(cookie, placeId ? `${payload}.${sign(payload).toString("base64url")}` : "", {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production" || req.nextUrl.protocol === "https:",
    sameSite: "strict",
    path: "/",
    maxAge: placeId ? sessionSeconds : 0,
  });
  return res;
}

export async function setupPin(input: z.infer<typeof setupInput>) {
  return transaction(async (client) => {
    const { rows: [store] } = await client.query(
      `SELECT id, operator_pin_hash FROM places
        WHERE operator_token = $1 AND store_uid = $2 AND accepts_holds FOR UPDATE`,
      [input.operator_token, input.store_uid],
    );
    if (!store) throw new ApiError(401, "store_auth_failed");
    if (store.operator_pin_hash) throw new ApiError(409, "pin_already_set");
    await client.query("UPDATE places SET operator_pin_hash = $2 WHERE id = $1", [store.id, hashPin(input.new_pin)]);
  });
}

export async function login(input: z.infer<typeof loginInput>) {
  const result = await transaction(async (client) => {
    const { rows: [store] } = await client.query(
      `SELECT id, name, store_uid, is_demo, operator_pin_hash, operator_pin_failures,
              operator_locked_until > clock_timestamp() AS locked,
              operator_locked_until IS NOT NULL AS had_lock
         FROM places WHERE operator_token = $1 AND store_uid = $2 AND accepts_holds FOR UPDATE`,
      [input.operator_token, input.store_uid],
    );
    if (!store?.operator_pin_hash) return { status: 401 } as const;
    if (store.locked) return { status: 423 } as const;
    if (!checkPin(input.pin, store.operator_pin_hash)) {
      const failures = (store.had_lock ? 0 : store.operator_pin_failures) + 1;
      await client.query(
        `UPDATE places SET operator_pin_failures = $2,
          operator_locked_until = CASE WHEN $2 >= 5 THEN clock_timestamp() + interval '15 minutes' END
          WHERE id = $1`,
        [store.id, failures],
      );
      return { status: failures >= 5 ? 423 : 401 } as const;
    }
    await client.query(
      "UPDATE places SET operator_pin_failures = 0, operator_locked_until = NULL WHERE id = $1",
      [store.id],
    );
    return { status: 200, id: String(store.id), name: String(store.name),
      store_uid: String(store.store_uid), is_demo: Boolean(store.is_demo) } as const;
  });
  if (result.status !== 200) {
    throw new ApiError(result.status, result.status === 423 ? "store_locked" : "store_auth_failed");
  }
  return result;
}
