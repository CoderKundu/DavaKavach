import { NextResponse } from "next/server";

export class ShortageError extends Error {
  constructor(public status: number, public code: keyof typeof messages) {
    super(code);
  }
}

const messages = {
  bad_request: ["Check the request.", "अनुरोध जाँचें।"],
  district_not_found: ["No such district.", "यह ज़िला नहीं मिला।"],
  officer_auth_required: ["Sign in with the officer key.", "अधिकारी कुंजी से लॉग इन करें।"],
  officer_auth_failed: ["Wrong officer key.", "अधिकारी कुंजी गलत है।"],
  officer_locked: ["Too many wrong tries. Wait 15 minutes.", "बहुत बार गलत कुंजी। 15 मिनट रुकें।"],
  not_configured: ["The shortage dashboard is not configured.", "कमी डैशबोर्ड कॉन्फ़िगर नहीं है।"],
  db_unavailable: ["The service is temporarily unavailable.", "सेवा अभी उपलब्ध नहीं है।"],
} as const;

export function json(data: unknown, status = 200) {
  return NextResponse.json(data, { status, headers: { "Cache-Control": "no-store" } });
}

export async function handle(run: () => Promise<Response>) {
  try {
    return await run();
  } catch (error) {
    const e = error instanceof ShortageError ? error : null;
    if (!e) console.error("Shortage API failure", error instanceof Error ? error.message : "Unknown error");
    const code = e?.code ?? "db_unavailable";
    const [en, hi] = messages[code];
    return json({ error: { code, message_en: en, message_hi: hi } }, e?.status ?? 503);
  }
}
