import { after } from "next/server";
import { z } from "zod";
import { ApiError, api, body, json } from "@/lib/store/api";
import { notifySearch, patientKey, readSearch, searchAction, updateSearch } from "@/lib/store/prescription-search";

type Context = { params: Promise<{ id: string }> };

async function requestId({ params }: Context) {
  const parsed = z.string().uuid().safeParse((await params).id);
  if (!parsed.success) throw new ApiError(404, "not_found");
  return parsed.data;
}

export function GET(req: Request, context: Context) {
  return api(async () => json(await readSearch(patientKey(req), await requestId(context))));
}

export function POST(req: Request, context: Context) {
  return api(async () => {
    const owner = patientKey(req);
    const id = await requestId(context);
    const { action } = await body(req, searchAction);
    await updateSearch(owner, id, action);
    after(() => notifySearch(id));
    return json(await readSearch(owner, id));
  });
}
