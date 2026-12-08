import { NextResponse } from "next/server";
import { z } from "zod";

export class ApiError extends Error {
  constructor(public status: number, public code: string) {
    super(code);
  }
}

export async function body<T>(req: Request, schema: z.ZodType<T>) {
  const data = await req.json().catch(() => null);
  const parsed = schema.safeParse(data);
  if (!parsed.success) throw new ApiError(400, "bad_request");
  return parsed.data;
}

export function json(data: unknown, status = 200) {
  return NextResponse.json(data, { status, headers: { "Cache-Control": "no-store" } });
}

export async function api(run: () => Promise<Response>) {
  try {
    return await run();
  } catch (error) {
    if (error instanceof ApiError) {
      const [en, hi] = errorMessages[error.code] ?? errorMessages.bad_request;
      return json({ error: {
        code: error.code, message_en: en, message_hi: hi, retry_after_s: null,
      } }, error.status);
    }
    console.error("Store API failure", error instanceof Error ? error.name : "Unknown error");
    const [en, hi] = errorMessages.db_unavailable;
    return json({ error: { code: "db_unavailable", message_en: en, message_hi: hi, retry_after_s: null } }, 503);
  }
}

const errorMessages: Record<string, [string, string]> = {
  bad_request: ["Check the submitted information.", "भरी गई जानकारी जाँचें।"],
  db_unavailable: ["The service is temporarily unavailable.", "सेवा अभी उपलब्ध नहीं है।"],
  store_auth_failed: ["Check your store link, ID and PIN.", "स्टोर लिंक, आईडी और पिन जाँचें।"],
  store_auth_required: ["Sign in using your store link.", "स्टोर लिंक से लॉग इन करें।"],
  store_locked: ["PIN locked for 15 minutes.", "पिन 15 मिनट के लिए लॉक है।"],
  pin_already_set: ["A PIN is already set.", "पिन पहले से सेट है।"],
  request_closed: ["This request is closed.", "यह अनुरोध बंद हो गया है।"],
  not_found: ["This record was not found.", "यह रिकॉर्ड नहीं मिला।"],
  invalid_hold_items: ["The hold contains invalid items.", "दवा अनुरोध में गलत जानकारी है।"],
  invalid_missing_items: ["Select the unavailable items.", "उपलब्ध न होने वाली दवा चुनें।"],
  hold_expired: ["This hold has expired.", "दवा रखने की अवधि समाप्त हो गई है।"],
  hold_unfulfilled: ["The store could not fulfil this hold.", "केंद्र यह दवा नहीं दे सका।"],
  hold_already_collected: ["This hold was already collected.", "दवा पहले ही दी जा चुकी है।"],
  push_unavailable: ["Phone notifications are not configured.", "फ़ोन सूचनाएँ कॉन्फ़िगर नहीं हैं।"],
  push_provider_unsupported: ["This browser’s push provider is unsupported. Try Chrome on Android.", "इस ब्राउज़र में पुश सेवा समर्थित नहीं है।"],
  admin_auth_required: ["An administrator credential is required.", "प्रशासक की अनुमति आवश्यक है।"],
  patient_key_required: ["Open this search on the device that started it.", "खोज शुरू करने वाले फ़ोन पर इसे खोलें।"],
  hold_not_allowed: ["This medicine cannot be reserved. Check the medicine again.", "यह दवा नहीं रखी जा सकती। दवा फिर से जाँचें।"],
  duplicate_medicine: ["Combine duplicate medicines into one line.", "एक ही दवा को एक पंक्ति में रखें।"],
  location_unavailable: ["Use your location or check the PIN code.", "अपना स्थान इस्तेमाल करें या पिन कोड जाँचें।"],
  search_rate_limit: ["Search limit reached. Try again later.", "खोज की सीमा पूरी हो गई। बाद में फिर कोशिश करें।"],
  search_limit: ["You already have two active searches or pickup plans.", "आपकी पहले से दो खोज या दवा लेने की योजनाएँ चालू हैं।"],
};
