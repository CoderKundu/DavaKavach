"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import type {
  HoldTokenCard,
  PatientHoldRequestView,
} from "@/lib/holds/patient";
import { useLang, type Lang } from "@/lib/useLang";

const ACTIVE_HOLD_STORAGE_KEY = "dk_active_hold_request_id";

function getDeviceId(): string | null {
  if (typeof window === "undefined") return null;
  return window.localStorage.getItem("dk_device_id");
}

function formatExpiryTime(iso: string, lang: Lang): string {
  try {
    const d = new Date(iso);
    return d.toLocaleTimeString(lang === "hi" ? "hi-IN" : "en-IN", {
      hour: "numeric",
      minute: "2-digit",
    });
  } catch {
    return "";
  }
}

function speakText(text: string, lang: Lang) {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
  try {
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = lang === "hi" ? "hi-IN" : "en-IN";
    utter.rate = 0.95;
    window.speechSynthesis.speak(utter);
  } catch {
    // ignore speech synthesis errors on unsupported browsers
  }
}

export default function PatientHome() {
  const [lang, switchLang] = useLang("hi");
  const [activeHold, setActiveHold] = useState<PatientHoldRequestView | null>(
    null
  );
  const [cancelling, setCancelling] = useState(false);
  const [cancelError, setCancelError] = useState<string | null>(null);

  // Manual token lookup ("मेरा टोकन / My Token")
  const [showTokenLookup, setShowTokenLookup] = useState(false);
  const [tokenQuery, setTokenQuery] = useState("");
  const [lookupLoading, setLookupLoading] = useState(false);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [lookedUpHold, setLookedUpHold] = useState<HoldTokenCard | null>(null);

  // Restore active hold request from localStorage if present
  useEffect(() => {
    if (typeof window === "undefined") return;
    const savedId = window.localStorage.getItem(ACTIVE_HOLD_STORAGE_KEY);
    const devId = getDeviceId();
    if (!savedId || !devId) return;

    let cancelled = false;

    async function fetchHold() {
      try {
        const res = await fetch(
          `/api/holds/requests/${encodeURIComponent(savedId!)}?device_id=${encodeURIComponent(devId!)}`
        );
        if (!res.ok) {
          if (res.status === 404) {
            window.localStorage.removeItem(ACTIVE_HOLD_STORAGE_KEY);
          }
          return;
        }
        const data: PatientHoldRequestView = await res.json();
        if (cancelled) return;
        if (
          data.status === "waiting" ||
          (data.status === "held" && data.hold?.status === "active")
        ) {
          setActiveHold(data);
        } else {
          window.localStorage.removeItem(ACTIVE_HOLD_STORAGE_KEY);
          setActiveHold(null);
        }
      } catch {
        // ignore network hiccups on home mount
      }
    }

    fetchHold();
    return () => {
      cancelled = true;
    };
  }, []);

  // Poll while activeHold is waiting or held
  useEffect(() => {
    if (!activeHold) return;
    const devId = getDeviceId();
    if (!devId) return;

    const intervalMs = activeHold.status === "waiting" ? 2000 : 10000;
    const timer = window.setInterval(async () => {
      try {
        const res = await fetch(
          `/api/holds/requests/${encodeURIComponent(activeHold.request_id)}?device_id=${encodeURIComponent(devId)}`
        );
        if (!res.ok) return;
        const data: PatientHoldRequestView = await res.json();
        if (
          data.status === "waiting" ||
          (data.status === "held" && data.hold?.status === "active")
        ) {
          setActiveHold(data);
        } else {
          window.localStorage.removeItem(ACTIVE_HOLD_STORAGE_KEY);
          setActiveHold(null);
        }
      } catch {
        // ignore
      }
    }, intervalMs);

    return () => window.clearInterval(timer);
  }, [activeHold]);

  async function handleCancelHold() {
    if (!activeHold) return;
    const devId = getDeviceId();
    if (!devId) return;
    setCancelling(true);
    setCancelError(null);
    try {
      const response = await fetch(
        `/api/holds/requests/${encodeURIComponent(activeHold.request_id)}/cancel`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ device_id: devId }),
        }
      );
      if (!response.ok) {
        const data = await response.json().catch(() => null);
        throw new Error(data?.error?.[`message_${lang}`]);
      }
      window.localStorage.removeItem(ACTIVE_HOLD_STORAGE_KEY);
      setActiveHold(null);
    } catch (error) {
      setCancelError((error instanceof Error && error.message) || (lang === "hi"
        ? "होल्ड रद्द नहीं हुआ। फिर से कोशिश करें।"
        : "Could not cancel the hold. Please try again."));
    } finally {
      setCancelling(false);
    }
  }

  async function handleLookupToken(e: React.FormEvent) {
    e.preventDefault();
    const cleaned = tokenQuery.trim().toUpperCase();
    if (!cleaned) return;
    setLookupError(null);
    setLookedUpHold(null);
    const devId = getDeviceId();
    if (!devId) {
      setLookupError(lang === "hi" ? "जिस ब्राउज़र पर होल्ड बनाया था, उसी पर टोकन खोजें।"
        : "Open the browser where you originally reserved the medicines.");
      return;
    }
    setLookupLoading(true);
    try {
      const res = await fetch(`/api/holds/${encodeURIComponent(cleaned)}`, {
        cache: "no-store",
        headers: { "x-device-id": devId },
      });
      const data = await res.json();
      if (!res.ok) {
        setLookupError(
          lang === "hi"
            ? data.error?.message_hi || "यह टोकन नहीं मिला।"
            : data.error?.message_en || "Token not found."
        );
        return;
      }
      setLookedUpHold(data);
    } catch {
      setLookupError(
        lang === "hi"
          ? "नेटवर्क में दिक्कत है। कृपया फिर से कोशिश करें।"
          : "Network error. Please try again."
      );
    } finally {
      setLookupLoading(false);
    }
  }

  const hi = lang === "hi";
  const currentOffering = activeHold?.targets.find(
    (t) => t.status === "offering"
  );

  const heroVoiceText = hi
    ? "दवा-कवच में आपका स्वागत है। पर्ची की फ़ोटो लें या बोलकर दवा का नाम बताएँ। हम बताएँगे कि दवा कहाँ मुफ़्त या सस्ती मिलेगी।"
    : "Welcome to DavaKavach. Take a photo of your prescription or speak your medicine name. We will show you where to get it free or at a lower price.";

  return (
    <main className="min-h-dvh bg-slate-50 text-slate-900 flex flex-col">
      {/* Top Bar */}
      <header className="sticky top-0 z-20 bg-white/95 backdrop-blur border-b border-slate-200">
        <div className="mx-auto max-w-md px-4 py-3 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <span
              aria-hidden="true"
              className="w-9 h-9 rounded-xl bg-teal-700 text-white grid place-items-center text-lg font-bold shrink-0"
            >
              द
            </span>
            <div className="leading-tight truncate">
              <div className="font-bold text-base text-slate-900 truncate">
                {hi ? "दवा-कवच" : "DavaKavach"}
              </div>
              <div className="text-[11px] text-slate-500 truncate">
                {hi ? "सस्ती और मुफ़्त दवा खोजें" : "Free & Affordable Medicines"}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => speakText(heroVoiceText, lang)}
              className="inline-flex items-center gap-1.5 rounded-full border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 active:scale-95 hover:bg-slate-50"
              aria-label={hi ? "सुनें" : "Listen"}
            >
              <span aria-hidden="true">🔊</span>
              <span>{hi ? "सुनें" : "Listen"}</span>
            </button>

            <div
              className="inline-flex rounded-full border border-slate-300 bg-slate-100 p-0.5 text-xs font-semibold"
              role="group"
              aria-label="Language"
            >
              <button
                type="button"
                onClick={() => switchLang("hi")}
                className={`rounded-full px-2.5 py-1 transition ${
                  hi ? "bg-teal-700 text-white shadow-xs" : "text-slate-700"
                }`}
              >
                हिंदी
              </button>
              <button
                type="button"
                onClick={() => switchLang("en")}
                className={`rounded-full px-2.5 py-1 transition ${
                  !hi ? "bg-teal-700 text-white shadow-xs" : "text-slate-700"
                }`}
              >
                EN
              </button>
            </div>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <div className="mx-auto w-full max-w-md flex-1 px-4 py-5 space-y-5">
        {/* Active Hold Token Banner (when returning patient has an active hold or live search) */}
        {activeHold?.status === "held" && activeHold.hold && (
          <section
            aria-label={hi ? "आपका सक्रिय टोकन" : "Your active token"}
            className="rounded-2xl border-2 border-emerald-600 bg-emerald-50 p-4 space-y-3 shadow-xs"
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-700 text-white px-2.5 py-0.5 text-xs font-semibold">
                  ✓ {hi ? "दवा अलग रखी गई है" : "Medicine Reserved"}
                </span>
                <p className="mt-1 text-xs text-emerald-900">
                  {hi
                    ? `काउंटर पर यह टोकन दिखाएँ (मान्य: ${formatExpiryTime(activeHold.hold.expires_at, lang)} तक)`
                    : `Show this token at the counter (valid until ${formatExpiryTime(activeHold.hold.expires_at, lang)})`}
                </p>
              </div>
              <button
                type="button"
                onClick={() =>
                  speakText(
                    hi
                      ? activeHold.hold!.voice_hi
                      : `Your medicine is reserved at ${activeHold.hold!.store.name}. Your token is ${activeHold.hold!.token.split("").join(" ")}.`,
                    lang
                  )
                }
                className="shrink-0 rounded-full bg-white border border-emerald-300 px-3 py-1 text-xs font-semibold text-emerald-900 active:scale-95"
              >
                🔊 {hi ? "सुनें" : "Listen"}
              </button>
            </div>

            <div className="rounded-xl bg-white border border-dashed border-emerald-600 py-3 px-4 text-center">
              <div className="text-3xl font-extrabold tracking-widest text-emerald-900 font-mono">
                {activeHold.hold.token}
              </div>
              <div className="mt-1 text-sm font-bold text-slate-900">
                {activeHold.hold.store.name}
              </div>
              {activeHold.hold.store.address && (
                <div className="text-xs text-slate-600">
                  {activeHold.hold.store.address}
                </div>
              )}
            </div>

            {activeHold.hold.items.length > 0 && (
              <ul className="text-xs text-emerald-950 space-y-1">
                {activeHold.hold.items.map((it) => (
                  <li
                    key={`${it.drug_code}-${it.salt_key}`}
                    className="flex items-center justify-between gap-2"
                  >
                    <span className="font-medium truncate">
                      • {it.generic_name} × {it.qty_packs}
                    </span>
                    {it.mrp != null && (
                      <span className="font-semibold shrink-0">₹{it.mrp}</span>
                    )}
                  </li>
                ))}
              </ul>
            )}

            <div className="flex items-center gap-2 pt-1">
              <a
                href={activeHold.hold.store.directions_url}
                target="_blank"
                rel="noopener noreferrer"
                className="flex-1 text-center rounded-xl bg-emerald-700 text-white py-2.5 px-3 text-sm font-bold active:scale-[0.99]"
              >
                📍 {hi ? "दुकान का रास्ता देखें" : "Open Directions"}
              </a>
              <button
                type="button"
                disabled={cancelling}
                onClick={handleCancelHold}
                className="rounded-xl border border-emerald-300 bg-white px-3 py-2.5 text-xs font-semibold text-slate-700 disabled:opacity-50"
              >
                {cancelling
                  ? "..."
                  : hi
                    ? "रद्द करें"
                    : "Cancel"}
              </button>
            </div>
          </section>
        )}

        {activeHold?.status === "waiting" && (
          <section
            aria-label={hi ? "दुकान से पुष्टि हो रही है" : "Checking nearby stores"}
            className="rounded-2xl border-2 border-amber-500 bg-amber-50 p-4 space-y-2.5"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-2 text-sm font-bold text-amber-950">
                <span className="w-2.5 h-2.5 rounded-full bg-amber-500 animate-pulse" />
                {hi
                  ? "पास की दुकान से दवा की जाँच हो रही है…"
                  : "Checking stock at nearby stores…"}
              </span>
              <button
                type="button"
                disabled={cancelling}
                onClick={handleCancelHold}
                className="text-xs font-semibold text-amber-900 underline"
              >
                {hi ? "रोकें" : "Cancel"}
              </button>
            </div>
            {currentOffering && (
              <p className="text-xs text-amber-900">
                {hi
                  ? `अभी पूछ रहे हैं: ${currentOffering.name}${currentOffering.seconds_left != null ? ` (${currentOffering.seconds_left} सेकंड)` : ""}`
                  : `Asking now: ${currentOffering.name}${currentOffering.seconds_left != null ? ` (${currentOffering.seconds_left}s left)` : ""}`}
              </p>
            )}
          </section>
        )}

        {activeHold && cancelError && <p role="alert" className="text-sm text-rose-900">{cancelError}</p>}

        {/* Simple, Human Headline */}
        <section className="space-y-2 pt-1">
          <h1 className="text-2xl font-extrabold leading-snug text-slate-900">
            {hi ? (
              <>
                पर्ची की फ़ोटो लें।
                <br />
                हम बताएँगे दवा कहाँ मुफ़्त या सस्ती मिलेगी।
              </>
            ) : (
              <>
                Take a photo of your prescription.
                <br />
                We&apos;ll show where it&apos;s free or cheaper.
              </>
            )}
          </h1>
          <p className="text-sm text-slate-600">
            {hi
              ? "उत्तर प्रदेश के सरकारी अस्पतालों (मुफ़्त) और जन औषधि केंद्रों में सही दवा खोजें।"
              : "Check free Uttar Pradesh government hospital medicines and affordable Jan Aushadhi Kendras near you."}
          </p>
        </section>

        {/* Primary Action Cards — Big, Thumb-Friendly */}
        <section className="grid gap-3.5" aria-label={hi ? "शुरू करें" : "Get started"}>
          <Link
            href="/scan"
            className="group relative flex flex-col items-center justify-center text-center gap-2 rounded-3xl bg-teal-700 hover:bg-teal-800 text-white px-6 py-8 shadow-sm transition active:scale-[0.99]"
          >
            <span
              aria-hidden="true"
              className="w-16 h-16 rounded-2xl bg-white/15 grid place-items-center text-3xl"
            >
              📷
            </span>
            <span className="text-xl font-extrabold tracking-tight">
              {hi ? "पर्ची या दवा की फ़ोटो लें" : "Take Photo of Prescription"}
            </span>
            <span className="text-xs text-teal-100 max-w-xs">
              {hi
                ? "डॉक्टर की पर्ची या दवा का पत्ता स्कैन करें — नाम छुपाने का पर्दा साथ है"
                : "Scan a prescription or medicine strip — built-in privacy cover hides your name"}
            </span>
          </Link>

          <Link
            href="/voice"
            className="flex items-center justify-between gap-3 rounded-2xl bg-white border-2 border-slate-900 hover:bg-slate-50 text-slate-900 px-5 py-4 shadow-2xs transition active:scale-[0.99]"
          >
            <div className="flex items-center gap-3.5 min-w-0">
              <span
                aria-hidden="true"
                className="w-12 h-12 rounded-xl bg-teal-50 text-teal-800 grid place-items-center text-2xl shrink-0"
              >
                🎤
              </span>
              <div className="min-w-0">
                <div className="text-base font-bold leading-tight">
                  {hi ? "बोलकर या लिखकर बताएँ" : "Speak or Type Medicine"}
                </div>
                <div className="text-xs text-slate-600 mt-0.5">
                  {hi
                    ? "हिंदी, भोजपुरी, अवधी या अंग्रेज़ी में बोलें"
                    : "Speak or type in Hindi, Hinglish, or English"}
                </div>
              </div>
            </div>
            <span aria-hidden="true" className="text-xl font-bold text-slate-400">
              →
            </span>
          </Link>
        </section>

        {/* Secondary Quick Links: My Token */}
        <div className="flex flex-wrap items-center justify-between gap-3 text-sm pt-1">
          <Link
            href="/scan"
            className="text-teal-800 font-semibold underline underline-offset-4"
          >
            {hi ? "फ़ोन से फ़ोटो चुनें" : "Choose photo from phone"}
          </Link>
          <Link href="/pickup" className="text-teal-800 font-semibold underline underline-offset-4">
            {hi ? "मेरी दवा की खोजें" : "My pharmacy pickups"}
          </Link>
          <button
            type="button"
            onClick={() => {
              setShowTokenLookup((v) => !v);
              setLookupError(null);
            }}
            className="text-slate-700 font-semibold underline underline-offset-4"
          >
            {hi ? "पुराना टोकन देखें" : "Check a legacy token"}
          </button>
        </div>

        {/* Optional Token Lookup Drawer */}
        {showTokenLookup && (
          <section className="rounded-2xl bg-white border border-slate-200 p-4 space-y-3 shadow-2xs">
            <form onSubmit={handleLookupToken} className="flex gap-2">
              <input
                type="text"
                value={tokenQuery}
                onChange={(e) => setTokenQuery(e.target.value)}
                placeholder={hi ? "जैसे: DK-7K3P" : "e.g. DK-7K3P"}
                className="flex-1 rounded-xl border border-slate-300 px-3 py-2 text-sm font-mono uppercase focus:outline-none focus:border-teal-700"
              />
              <button
                type="submit"
                disabled={lookupLoading}
                className="rounded-xl bg-slate-900 text-white px-4 py-2 text-sm font-bold disabled:opacity-50"
              >
                {lookupLoading ? "..." : hi ? "खोजें" : "Find"}
              </button>
            </form>

            {lookupError && (
              <p className="text-xs font-medium text-red-700">{lookupError}</p>
            )}

            {lookedUpHold && (
              <div className="rounded-xl border border-emerald-300 bg-emerald-50 p-3 space-y-2 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-mono text-base font-extrabold text-emerald-900">
                    {lookedUpHold.token}
                  </span>
                  <span className="rounded-full bg-white px-2 py-0.5 font-semibold text-emerald-800 border border-emerald-200">
                    {lookedUpHold.status}
                  </span>
                </div>
                <div className="font-semibold text-slate-900">
                  {lookedUpHold.store.name}
                </div>
                <a
                  href={lookedUpHold.store.directions_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-block font-semibold text-teal-800 underline"
                >
                  📍 {hi ? "रास्ता देखें" : "Open in Google Maps"}
                </a>
              </div>
            )}
          </section>
        )}

        {/* Plain-Language Trust Strip (Zero Jargon) */}
        <section
          aria-label={hi ? "दवा-कवच कैसे मदद करता है" : "How DavaKavach helps"}
          className="rounded-2xl bg-white border border-slate-200 p-4 space-y-3"
        >
          <div className="grid grid-cols-3 gap-2 text-center">
            <div className="rounded-xl bg-emerald-50 p-2.5 space-y-1">
              <div className="text-lg" aria-hidden="true">
                🏥
              </div>
              <div className="text-xs font-bold text-emerald-950">
                {hi ? "मुफ़्त सरकारी दवा" : "Free Govt Stock"}
              </div>
              <div className="text-[11px] text-emerald-800 leading-tight">
                {hi ? "सरकारी अस्पताल जाँच" : "UP hospital list"}
              </div>
            </div>

            <div className="rounded-xl bg-teal-50 p-2.5 space-y-1">
              <div className="text-lg" aria-hidden="true">
                💊
              </div>
              <div className="text-xs font-bold text-teal-950">
                {hi ? "जन औषधि बचत" : "Jan Aushadhi"}
              </div>
              <div className="text-[11px] text-teal-800 leading-tight">
                {hi ? "80% तक कम दाम" : "Up to 80% cheaper"}
              </div>
            </div>

            <div className="rounded-xl bg-slate-100 p-2.5 space-y-1">
              <div className="text-lg" aria-hidden="true">
                🔒
              </div>
              <div className="text-xs font-bold text-slate-900">
                {hi ? "पूरी सुरक्षा" : "Private & Safe"}
              </div>
              <div className="text-[11px] text-slate-600 leading-tight">
                {hi ? "फ़ोटो सेव नहीं होती" : "No photo saved"}
              </div>
            </div>
          </div>

          <p className="text-[11px] text-slate-500 text-center leading-relaxed">
            {hi
              ? "खास दवाओं (जैसे थायरॉइड, दिल या मिर्गी की दवा) का ब्रांड हम कभी नहीं बदलते — सीधे डॉक्टर से पूछने की सलाह देते हैं।"
              : "Sensitive medicines (like thyroid, heart, or seizure drugs) are locked — we never suggest switching brands without your doctor."}
          </p>
        </section>
      </div>

      {/* Subtle Footer for Pharmacy Staff */}
      <footer className="mx-auto w-full max-w-md px-4 py-4 border-t border-slate-200/70 flex items-center justify-between text-xs text-slate-500">
        <span>{hi ? "दवा-कवच · उत्तर प्रदेश" : "DavaKavach · Uttar Pradesh"}</span>
        <Link
          href="/store"
          className="hover:text-slate-800 underline underline-offset-2"
        >
          {hi ? "दुकानदार काउंटर →" : "Pharmacy Counter →"}
        </Link>
      </footer>
    </main>
  );
}
