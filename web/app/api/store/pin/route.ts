import type { NextRequest } from "next/server";
import { api, body, json } from "@/lib/store/api";
import { setupPin, setupInput } from "@/lib/store/store-auth";

export function POST(req: NextRequest) {
  return api(async () => {
    await setupPin(await body(req, setupInput));
    return json({ status: "configured" }, 201);
  });
}
