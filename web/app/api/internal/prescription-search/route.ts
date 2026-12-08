import { requireAdmin } from "@/lib/store/admin-auth";
import { api, json } from "@/lib/store/api";
import { runSearchTick } from "@/lib/store/prescription-search";

export const maxDuration = 60;

export function POST(req: Request) {
  return api(async () => {
    requireAdmin(req);
    await runSearchTick();
    return json({ ok: true });
  });
}
