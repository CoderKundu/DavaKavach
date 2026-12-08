import { after } from "next/server";
import { api, body, json } from "@/lib/store/api";
import { createSearch, notifySearch, patientKey, readSearch, searchInput } from "@/lib/store/prescription-search";

export function POST(req: Request) {
  return api(async () => {
    const owner = patientKey(req);
    const id = await createSearch(owner, await body(req, searchInput));
    after(() => notifySearch(id));
    return json(await readSearch(owner, id), 201);
  });
}
