import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { apiError } from "@/lib/errors";
import { resolveSealedTicket } from "@/lib/match/resolve-line";
import { buildESanjeevani } from "@/lib/rules";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ResolveBodySchema = z.object({
  ticket: z.string().min(10),
  device_id: z.string().optional(),
  pick: z.object({
    icon: z.string().optional(),
    choice_index: z.number().int().min(0).max(10).optional(),
    unsure: z.boolean().optional(),
  }),
});

export async function POST(req: NextRequest) {
  let body: z.infer<typeof ResolveBodySchema>;
  try {
    body = ResolveBodySchema.parse(await req.json());
  } catch {
    return apiError(
      400,
      "bad_request",
      "Invalid resolve request payload.",
      "अमान्य अनुरोध। कृपया दोबारा चुनें।"
    );
  }

  try {
    const res = await resolveSealedTicket({
      ticket: body.ticket,
      pick: body.pick,
    });

    if (!res.ok) {
      if (res.code === "ticket_expired") {
        return apiError(
          410,
          "ticket_expired",
          "This confirmation expired (30 min limit). Please speak or search again.",
          "यह पुष्टि समय समाप्त हो गया है। कृपया दोबारा बोलें या खोजें।"
        );
      }
      return apiError(
        400,
        "bad_request",
        "Invalid confirmation ticket.",
        "अमान्य टिकट। कृपया दोबारा प्रयास करें।"
      );
    }

    const esanjeevani = buildESanjeevani(
      res.esanjeevaniTriggers,
      res.line.read_as ? [res.line.read_as] : [],
      res.line.flags.locked || res.line.status === "unsure"
        ? [res.line.read_as || "this medicine"]
        : [],
      res.lockReasonSummary
    );

    return NextResponse.json({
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
