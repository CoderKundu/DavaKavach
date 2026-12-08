import type { NextRequest } from "next/server";
import { requireOfficer } from "@/lib/shortage/auth";
import { summary } from "@/lib/shortage/data";
import { handle } from "@/lib/shortage/http";
import { readFilters } from "@/lib/shortage/params";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const cell = (v: unknown) => {
  const s = String(v ?? "");
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

// GET /api/shortage/export?days=7 -> CSV of the ranked list, for the district drug warehouse
export function GET(req: NextRequest) {
  return handle(async () => {
    requireOfficer(req);
    const f = readFilters(req);
    const data = await summary(f);
    const head = ["rank", "district", "medicine", "salt_key", "priority", "shortage_rate", "not_in_stock", "asked", "demand", "trend", "essential", "high_risk", "kendras_short"];
    const lines = data.top.map((r) => [r.rank, r.district, r.name, r.salt_key, r.priority, r.shortage_rate, r.not_in_stock, r.asked, r.demand, r.trend, r.essential, r.high_risk, r.kendras_short].map(cell).join(","));
    const note = data.totals.includes_simulated ? "# includes simulated demo data\n" : "";
    return new Response(`${note}${head.join(",")}\n${lines.join("\n")}\n`, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="davakavach-shortage-${f.days}d.csv"`,
        "Cache-Control": "no-store",
      },
    });
  });
}
