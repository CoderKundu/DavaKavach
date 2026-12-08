import { NextRequest, NextResponse } from "next/server";
import { apiError } from "@/lib/errors";
import {
  getPatientHoldByToken,
  HoldServiceError,
} from "@/lib/holds/patient";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ token: string }> }
) {
  const { token } = await context.params;
  const deviceId = req.headers.get("x-device-id") || req.nextUrl.searchParams.get("device_id") || "";
  if (!deviceId) {
    return apiError(
      400,
      "bad_request",
      "Missing device_id.",
      "डिवाइस आईडी आवश्यक है।"
    );
  }

  try {
    const card = await getPatientHoldByToken({ token, deviceId });
    return NextResponse.json(card, { headers: { "Cache-Control": "private, no-store" } });
  } catch (err) {
    if (err instanceof HoldServiceError) {
      return apiError(err.status, err.code, err.message_en, err.message_hi);
    }
    return apiError(
      503,
      "db_unavailable",
      "Could not load hold token.",
      "होल्ड टोकन लोड नहीं हो सका।"
    );
  }
}
