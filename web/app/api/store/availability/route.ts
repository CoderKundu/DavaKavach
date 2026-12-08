import { after, type NextRequest } from "next/server";
import { api, body, json } from "@/lib/store/api";
import { availabilityInput, notifySearch, submitAvailability } from "@/lib/store/prescription-search";
import { storeId } from "@/lib/store/store-auth";

export function POST(req: NextRequest) {
  return api(async () => {
    const placeId = storeId(req);
    const input = await body(req, availabilityInput);
    const result = await submitAvailability(placeId, input);
    after(() => notifySearch(input.request_id));
    return json(result);
  });
}
