import type { NextRequest } from "next/server";
import { api, body, json } from "@/lib/store/api";
import { login, loginInput, setSession } from "@/lib/store/store-auth";

export function POST(req: NextRequest) {
  return api(async () => {
    const input = await body(req, loginInput);
    const { id, status, ...store } = await login(input);
    return setSession(req, json({ store }, status), id);
  });
}
