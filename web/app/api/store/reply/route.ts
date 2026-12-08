import { after, type NextRequest } from "next/server";
import { api, body, json } from "@/lib/store/api";
import { storeId } from "@/lib/store/store-auth";
import { reply, replyInput } from "@/lib/store/holds";
import { dispatchStorePush, pushConfig } from "@/lib/store/store-push";

export function POST(req: NextRequest) {
  return api(async () => {
    const id = storeId(req);
    const input = await body(req, replyInput);
    const result = await reply(id, input);
    if ("notifyNext" in result) {
      if (result.notifyNext && pushConfig()) {
        after(async () => {
          await dispatchStorePush(input.request_id).catch(() => console.error("Could not send next store alert"));
        });
      }
      return json({ status: result.status });
    }
    return json(result);
  });
}
