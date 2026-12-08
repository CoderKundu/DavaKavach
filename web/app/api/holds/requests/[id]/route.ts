import { after } from "next/server";
import { z } from "zod";
import { ApiError, api, body, json } from "@/lib/store/api";
import { getPatientHoldRequest, HoldServiceError } from "@/lib/holds/patient";
import { notifySearch, patientKey, readSearch, searchAction, updateSearch } from "@/lib/store/prescription-search";

type Context = { params: Promise<{ id: string }> };

async function requestId({ params }: Context) {
  const parsed = z.string().uuid().safeParse((await params).id);
  if (!parsed.success) throw new ApiError(404, "not_found");
  return parsed.data;
}

export function GET(req: Request, context: Context) {
  return api(async () => {
    const id = await requestId(context);
    const deviceId = new URL(req.url).searchParams.get("device_id");
    if (!req.headers.has("x-hold-key") && deviceId) {
      try {
        return json(await getPatientHoldRequest({ requestId: id, deviceId }));
      } catch (error) {
        if (error instanceof HoldServiceError) throw new ApiError(error.status, error.code);
        throw error;
      }
    }
    return json(await readSearch(patientKey(req), id));
  });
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
