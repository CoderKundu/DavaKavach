import type { NextRequest } from "next/server";
import { api, json } from "@/lib/store/api";
import { setSession } from "@/lib/store/store-auth";

export function POST(req: NextRequest) {
  return api(async () => {
    return setSession(req, json({ status: "signed_out" }));
  });
}
