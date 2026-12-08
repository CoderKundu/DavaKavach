import { NextResponse } from "next/server";

export type ErrorCode =
  | "bad_request"
  | "image_invalid"
  | "image_too_large"
  | "audio_invalid"
  | "audio_too_large"
  | "audio_too_long"
  | "store_auth_required"
  | "store_auth_failed"
  | "link_invalid"
  | "not_found"
  | "hold_limit"
  | "hold_not_allowed"
  | "request_closed"
  | "ticket_expired"
  | "store_locked"
  | "rate_limited"
  | "daily_quota_reached"
  | "voice_deferred"
  | "ai_unavailable"
  | "db_unavailable";

export interface ErrorEnvelope {
  error: {
    code: ErrorCode;
    message_en: string;
    message_hi: string;
    retry_after_s: number | null;
  };
}

export function apiError(
  status: number,
  code: ErrorCode,
  message_en: string,
  message_hi: string,
  retry_after_s: number | null = null
): NextResponse<ErrorEnvelope> {
  const headers: Record<string, string> = {};
  if (retry_after_s !== null && retry_after_s > 0) {
    headers["Retry-After"] = String(Math.ceil(retry_after_s));
  }
  return NextResponse.json(
    { error: { code, message_en, message_hi, retry_after_s } },
    { status, headers }
  );
}
