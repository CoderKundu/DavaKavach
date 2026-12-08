import { after, NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { apiError } from "@/lib/errors";
import { findNearbyPlaces } from "@/lib/places";
import { recordDemand } from "@/lib/shortage/demand";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NearbyRequestSchema = z.object({
  origin: z
    .object({
      lat: z.number().min(-90).max(90),
      lon: z.number().min(-180).max(180),
      accuracy_m: z.number().nullable().optional(),
    })
    .nullable()
    .optional(),
  pincode: z.string().max(10).nullable().optional(),
  salt_keys: z.array(z.string()).max(10).optional().default([]),
  need: z
    .array(z.enum(["govt", "ja_kendra"]))
    .min(1)
    .max(2)
    .optional()
    .default(["govt", "ja_kendra"]),
  radius_km: z.number().min(2).max(50).optional().default(10),
  limit: z.number().int().min(1).max(12).optional().default(6),
});

/**
 * POST /api/nearby
 * Live PostGIS search for nearest UP Jan Aushadhi Kendras (exact_location first)
 * and UP Govt Hospitals (DH/CHC/PHC/SHC) carrying L1 free medicines.
 * Returns distance cards + Google Maps directions links only (no Leaflet pins).
 */
export async function POST(req: NextRequest) {
  let body: z.infer<typeof NearbyRequestSchema>;
  try {
    body = NearbyRequestSchema.parse(await req.json());
  } catch {
    return apiError(
      400,
      "bad_request",
      "Invalid location or pincode parameters.",
      "कृपया सही लोकेशन या 6 अंकों का पिनकोड दर्ज करें।"
    );
  }

  try {
    const res = await findNearbyPlaces({
      origin: body.origin,
      pincode: body.pincode,
      saltKeys: body.salt_keys,
      need: body.need,
      radiusKm: body.radius_km,
      limit: body.limit,
    });

    if (!res.ok) {
      return apiError(
        404,
        "not_found",
        "Pincode not found in Uttar Pradesh directory. Please check or use GPS.",
        "यह पिनकोड उत्तर प्रदेश सूची में नहीं मिला। कृपया जाँचें या GPS का उपयोग करें।"
      );
    }

    // Shortage dashboard demand signal: +1 per medicine for the patient's district (no personal data).
    if (res.data.origin_kind !== "fallback_lucknow" && body.salt_keys.length) {
      const district = res.data.ja_kendra[0]?.district ?? res.data.govt[0]?.district ?? null;
      after(() => recordDemand(district, body.salt_keys).catch(() => console.error("Could not record demand")));
    }

    return NextResponse.json(res.data);
  } catch {
    return apiError(
      503,
      "db_unavailable",
      "Location database temporarily unreachable.",
      "लोकेशन डेटाबेस अभी उपलब्ध नहीं है। कृपया थोड़ी देर बाद प्रयास करें।"
    );
  }
}
