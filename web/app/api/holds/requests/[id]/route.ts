import { NextRequest, NextResponse } from "next/server";
import { apiError } from "@/lib/errors";
import {
  getPatientHoldRequest,
  HoldServiceError,
} from "@/lib/holds/patient";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const deviceId = req.nextUrl.searchParams.get("device_id") || "";
  if (!deviceId) {
    return apiError(
      400,
      "bad_request",
      "Missing device_id.",
      "डिवाइस आईडी आवश्यक है।"
    );
  }

  try {
    const view = await getPatientHoldRequest({ requestId: id, deviceId });
    return NextResponse.json(view);
  } catch (err) {
    if (err instanceof HoldServiceError) {
      return apiError(err.status, err.code, err.message_en, err.message_hi);
    }
    return apiError(
      503,
      "db_unavailable",
      "Could not check hold status.",
      "होल्ड स्थिति अभी जाँची नहीं जा सकी।"
    );
  }
}
