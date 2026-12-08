import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import type { NextRequest, NextResponse } from "next/server";
import { ShortageError } from "./http";

// Health officials sign in once with a shared officer key (env SHORTAGE_VIEW_KEY, 16+ chars).
// The browser then holds a 12 h signed cookie. No personal data is shown on the dashboard.
const cookie = "dk_officer";
const sessionSeconds = 12 * 60 * 60;
const maxFails = 5;
const g = globalThis as unknown as { __dkOfficerFails?: Map<string, number[]> };

function viewKey() {
  const key = process.env.SHORTAGE_VIEW_KEY;
  if (!key || key.length < 16) throw new ShortageError(503, "not_configured");
  return key;
}

const mac = (payload: string) => createHmac("sha256", `officer:${viewKey()}`).update(payload).digest("base64url");
const digest = (v: string) => createHash("sha256").update(v).digest();

function clientIp(req: NextRequest) {
  return req.headers.get("x-forwarded-for")?.split(",")[0].trim() || req.headers.get("x-real-ip") || "local";
}

export function checkOfficerKey(req: NextRequest, supplied: string) {
  const key = viewKey();
  if (!g.__dkOfficerFails) g.__dkOfficerFails = new Map();
  const ip = clientIp(req);
  const now = Date.now();
  const fails = (g.__dkOfficerFails.get(ip) ?? []).filter((t) => t > now - 15 * 60_000);
  if (fails.length >= maxFails) throw new ShortageError(423, "officer_locked");
  if (!timingSafeEqual(digest(supplied), digest(key))) {
    fails.push(now);
    g.__dkOfficerFails.set(ip, fails);
    throw new ShortageError(fails.length >= maxFails ? 423 : 401, fails.length >= maxFails ? "officer_locked" : "officer_auth_failed");
  }
  g.__dkOfficerFails.delete(ip);
}

export function setOfficerSession(req: NextRequest, res: NextResponse, signIn = true) {
  const exp = Math.floor(Date.now() / 1000) + sessionSeconds;
  const payload = Buffer.from(JSON.stringify({ role: "officer", exp })).toString("base64url");
  res.cookies.set(cookie, signIn ? `${payload}.${mac(payload)}` : "", {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production" || req.nextUrl.protocol === "https:",
    sameSite: "strict",
    path: "/",
    maxAge: signIn ? sessionSeconds : 0,
  });
  return res;
}

export function requireOfficer(req: NextRequest) {
  const value = req.cookies.get(cookie)?.value ?? "";
  const [payload, sig] = value.split(".");
  if (!payload || !sig) throw new ShortageError(401, "officer_auth_required");
  const expected = Buffer.from(mac(payload));
  const got = Buffer.from(sig);
  if (expected.length !== got.length || !timingSafeEqual(expected, got)) {
    throw new ShortageError(401, "officer_auth_required");
  }
  try {
    const { exp } = JSON.parse(Buffer.from(payload, "base64url").toString()) as { exp: number };
    if (!(exp > Date.now() / 1000)) throw new Error("expired");
  } catch {
    throw new ShortageError(401, "officer_auth_required");
  }
}
