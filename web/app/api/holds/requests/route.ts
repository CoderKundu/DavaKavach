import { after, NextRequest, NextResponse } from "next/server";
import { apiError } from "@/lib/errors";
import {
  createPatientHoldRequest,
  CreateHoldRequestSchema,
  HoldServiceError,
} from "@/lib/holds/patient";
import { runStoreOffers } from "@/lib/store/store-offers";
import { hashDeviceId } from "@/lib/voice/quota";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 100;

const HOLD_IP_LIMIT_PER_HOUR = Number(process.env.HOLD_IP_LIMIT_PER_HOUR || 8);

const g = globalThis as unknown as { __dkHoldIpRate?: Map<string, number[]> };

function getClientIp(req: NextRequest): string {
  const fwd = req.headers.get("x-forwarded-for");
  if (fwd) return fwd.split(",")[0].trim();
  return req.headers.get("x-real-ip") || "local";
}

function checkHoldIpLimit(ip: string): { ok: boolean; retryAfterS: number } {
  if (!g.__dkHoldIpRate) g.__dkHoldIpRate = new Map();
  const key = hashDeviceId(`ip:${ip}`);
  const now = Date.now();
  const cutoff = now - 3600_000;
  const arr = (g.__dkHoldIpRate.get(key) || []).filter((t) => t > cutoff);
  if (arr.length >= HOLD_IP_LIMIT_PER_HOUR) {
    const retryAfterS = Math.max(
      1,
      Math.ceil((arr[0] + 3600_000 - now) / 1000)
    );
    g.__dkHoldIpRate.set(key, arr);
    return { ok: false, retryAfterS };
  }
  arr.push(now);
  g.__dkHoldIpRate.set(key, arr);
  return { ok: true, retryAfterS: 0 };
}

export async function POST(req: NextRequest) {
  let body;
  try {
    body = CreateHoldRequestSchema.parse(await req.json());
  } catch {
    return apiError(
      400,
      "bad_request",
      "Invalid hold request. Select 1–5 Jan Aushadhi medicines.",
      "कृपया होल्ड के लिए 1 से 5 जन औषधि दवाएँ चुनें।"
    );
  }

  const ipRate = checkHoldIpLimit(getClientIp(req));
  if (!ipRate.ok) {
    return apiError(
      429,
      "rate_limited",
      "Too many hold requests from this network. Please try again later.",
      "इस नेटवर्क से बहुत अधिक होल्ड अनुरोध भेजे गए हैं। कृपया थोड़ी देर बाद प्रयास करें।",
      ipRate.retryAfterS
    );
  }

  try {
    const created = await createPatientHoldRequest(body);
    after(() => runStoreOffers(created.request_id));
    return NextResponse.json(created, { status: 201 });
  } catch (err) {
    if (err instanceof HoldServiceError) {
      return apiError(err.status, err.code, err.message_en, err.message_hi);
    }
    return apiError(
      503,
      "db_unavailable",
      "Could not create hold request right now. Please try again.",
      "अभी होल्ड अनुरोध नहीं बन सका। कृपया थोड़ी देर बाद प्रयास करें।"
    );
  }
}
