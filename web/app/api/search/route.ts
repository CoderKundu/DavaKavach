import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { apiError } from "@/lib/errors";
import { decideInputLine } from "@/lib/match/resolve-line";
import { buildESanjeevani } from "@/lib/rules";
import { parseBilingualTextToLines } from "@/lib/text/normalize";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const SearchBodySchema = z.object({
  q: z.string().min(1).max(120),
  line_no: z.number().int().min(1).default(1),
  form: z.string().optional(),
  device_id: z.string().optional(),
});

export async function POST(req: NextRequest) {
  let body: z.infer<typeof SearchBodySchema>;
  try {
    body = SearchBodySchema.parse(await req.json());
  } catch {
    return apiError(
      400,
      "bad_request",
      "Please enter a medicine name to search.",
      "कृपया खोजने के लिए दवा का नाम लिखें।"
    );
  }

  try {
    const readId = "sr_" + crypto.randomBytes(4).toString("hex");
    const parsed = parseBilingualTextToLines(body.q.trim());
    const first = parsed.lines[0];
    const res = await decideInputLine({
      readId,
      line: {
        line_no: body.line_no,
        raw_text: body.q.trim(),
        medicine_name: first?.medicine_name || parsed.normalized_text || body.q.trim(),
        strength: first?.strength ?? null,
        form: body.form || first?.form || "unknown",
        confidence: 1.0,
      },
      source: "typed",
    });

    const esanjeevani = buildESanjeevani(
      res.esanjeevaniTriggers,
      res.line.read_as ? [res.line.read_as] : [body.q.trim()],
      res.line.flags.locked || res.line.status === "not_found"
        ? [res.line.read_as || body.q.trim()]
        : [],
      res.lockReasonSummary
    );

    return NextResponse.json({
      read_id: readId,
      line: res.line,
      schemes: res.schemes,
      esanjeevani,
    });
  } catch {
    return apiError(
      503,
      "db_unavailable",
      "Database temporarily unreachable.",
      "डेटाबेस अभी उपलब्ध नहीं है।"
    );
  }
}
