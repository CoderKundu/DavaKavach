import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { apiError } from "@/lib/errors";
import {
  cancelPatientHoldRequest,
  HoldServiceError,
} from "@/lib/holds/patient";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const CancelSchema = z.object({
  device_id: z.string().trim().min(1).max(120),
});

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  let body;
  try {
    body = CancelSchema.parse(await req.json());
  } catch {
    return apiError(
      400,
      "bad_request",
      "Missing device_id.",
      "डिवाइस आईडी आवश्यक है।"
    );
  }

  try {
    const out = await cancelPatientHoldRequest({
      requestId: id,
      deviceId: body.device_id,
    });
    return NextResponse.json(out);
  } catch (err) {
    if (err instanceof HoldServiceError) {
      return apiError(err.status, err.code, err.message_en, err.message_hi);
    }
    return apiError(
      503,
      "db_unavailable",
      "Could not cancel hold.",
      "होल्ड रद्द नहीं किया जा सका।"
    );
  }
}
