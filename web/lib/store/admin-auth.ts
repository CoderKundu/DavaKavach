import { createHash, timingSafeEqual } from "node:crypto";
import { ApiError } from "./api";

export function requireAdmin(req: Request) {
  const key = process.env.ADMIN_SECRET;
  if (!key || key.length < 32) throw new ApiError(503, "push_unavailable");
  const digest = (value: string) => createHash("sha256").update(value).digest();
  if (!timingSafeEqual(digest(req.headers.get("authorization") ?? ""), digest(`Bearer ${key}`))) {
    throw new ApiError(401, "admin_auth_required");
  }
}
