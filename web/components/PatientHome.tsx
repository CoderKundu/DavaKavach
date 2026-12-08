"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import {
  Camera,
  ChevronRight,
  CircleCheck,
  Clock,
  History,
  Hospital,
  Mic,
  Navigation,
  Pill,
  Search,
  Share2,
  ShieldCheck,
  Store,
  Tablets,
  Ticket,
} from "lucide-react";
import {
  AppBar,
  Badge,
  Button,
  ButtonLink,
  Card,
  Content,
  IconTile,
  ListenButton,
  Notice,
  Screen,
  SectionTitle,
  Spinner,
  cx,
} from "@/components/ui";
import type {
  HoldTokenCard,
  PatientHoldRequestView,
} from "@/lib/holds/patient";
import { useLang, type Lang } from "@/lib/useLang";
import { whatsappTokenUrl } from "@/lib/share";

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

export default function PatientHome() {
  const [lang, switchLang] = useLang("hi");
  const [activeHold, setActiveHold] = useState<PatientHoldRequestView | null>(
    null
  );
  const [cancelling, setCancelling] = useState(false);
  const [confirmCancel, setConfirmCancel] = useState(false);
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
      setConfirmCancel(false);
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

  const heroVoice = {
    hi: "दवा-कवच में आपका स्वागत है। पर्ची की फ़ोटो लें या बोलकर दवा का नाम बताएँ। हम बताएँगे कि दवा कहाँ मुफ़्त या सस्ती मिलेगी।",
    en: "Welcome to DavaKavach. Take a photo of your prescription or speak your medicine name. We will show you where to get it free or at a lower price.",
  };

  const held = activeHold?.status === "held" ? activeHold.hold : null;

  return (
    <Screen>
      <AppBar listen={heroVoice} />

      <Content>
        {/* Returning patient: medicine already kept aside */}
        {held && (
          <Card
            tone="free"
            className="overflow-hidden p-0"
            aria-label={hi ? "आपका टोकन" : "Your token"}
          >
            <div className="flex items-center justify-between gap-2 bg-free-700 px-4 py-2.5 text-white">
              <span className="flex items-center gap-2 font-bold">
                <CircleCheck size={20} aria-hidden="true" />
                {hi ? "दवा आपके लिए रखी है" : "Your medicine is kept aside"}
              </span>
              <ListenButton
                variant="icon"
                lang={lang}
                text={
                  hi
                    ? held.voice_hi
                    : `Your medicine is reserved at ${held.store.name}. Your token is ${held.token.split("").join(" ")}.`
                }
              />
            </div>
            <div className="space-y-4 p-4">
              <div className="rounded-2xl border-2 border-dashed border-free-200 bg-white px-4 py-3 text-center">
                <div className="text-[15px] text-ink-600">
                  {hi ? "काउंटर पर यह टोकन दिखाएँ" : "Show this token at the counter"}
                </div>
                <div className="font-mono text-4xl font-extrabold tracking-[0.12em] text-ink-900">
                  {held.token}
                </div>
                <div className="mt-1 inline-flex items-center gap-1.5 text-[15px] font-semibold text-free-800">
                  <Clock size={16} aria-hidden="true" />
                  {hi
                    ? `${formatExpiryTime(held.expires_at, lang)} तक`
                    : `Until ${formatExpiryTime(held.expires_at, lang)}`}
                </div>
              </div>

              <div className="flex items-start gap-3">
                <IconTile icon={Store} tone="free" size="sm" />
                <div className="min-w-0">
                  <div className="font-bold text-ink-900">{held.store.name}</div>
                  {held.store.address && (
                    <div className="text-[15px] text-ink-600">{held.store.address}</div>
                  )}
                </div>
              </div>

              {held.items.length > 0 && (
                <ul className="divide-y divide-free-100 rounded-2xl bg-white px-3.5 text-[15px]">
                  {held.items.map((it) => (
                    <li
                      key={`${it.drug_code}-${it.salt_key}`}
                      className="flex items-center justify-between gap-3 py-2.5"
                    >
                      <span className="min-w-0 truncate font-medium text-ink-900">
                        {it.generic_name}{" "}
                        <span className="text-ink-500">× {it.qty_packs}</span>
                      </span>
                      {it.mrp != null && (
                        <span className="tabular shrink-0 font-bold">₹{it.mrp}</span>
                      )}
                    </li>
                  ))}
                </ul>
              )}

              {confirmCancel ? (
                <div className="space-y-2 rounded-2xl bg-white p-3">
                  <p className="text-[15px] font-semibold text-ink-900">
                    {hi ? "क्या टोकन रद्द करें? दवा दुकान पर वापस चली जाएगी।" : "Cancel this token? The store will put the medicine back."}
                  </p>
                  <div className="flex gap-2">
                    <Button variant="danger" className="flex-1" loading={cancelling} onClick={handleCancelHold}>
                      {hi ? "हाँ, रद्द करें" : "Yes, cancel"}
                    </Button>
                    <Button variant="secondary" className="flex-1" onClick={() => setConfirmCancel(false)}>
                      {hi ? "नहीं" : "No"}
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="flex gap-2">
                  <ButtonLink
                    href={held.store.directions_url}
                    external
                    variant="success"
                    icon={Navigation}
                    className="flex-1"
                  >
                    {hi ? "रास्ता देखें" : "Directions"}
                  </ButtonLink>
                  <Button variant="secondary" onClick={() => setConfirmCancel(true)}>
                    {hi ? "रद्द करें" : "Cancel"}
                  </Button>
                </div>
              )}
              {!confirmCancel && (
                <ButtonLink
                  href={whatsappTokenUrl(lang, {
                    token: held.token,
                    store: held.store.name,
                    address: held.store.address,
                    until: formatExpiryTime(held.expires_at, lang),
                    directions: held.store.directions_url,
                  })}
                  external
                  variant="secondary"
                  full
                  icon={Share2}
                >
                  {hi ? "WhatsApp पर भेजें" : "Send on WhatsApp"}
                </ButtonLink>
              )}
            </div>
          </Card>
        )}

        {/* Live search: waiting for a store to answer */}
        {activeHold?.status === "waiting" && (
          <Card tone="warn" aria-live="polite" aria-label={hi ? "दुकान से पूछ रहे हैं" : "Asking nearby stores"}>
            <div className="flex items-start gap-3">
              <span className="relative mt-1.5 flex h-3 w-3 shrink-0">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-warn-500 opacity-70" />
                <span className="relative inline-flex h-3 w-3 rounded-full bg-warn-500" />
              </span>
              <div className="min-w-0 flex-1">
                <div className="font-bold text-warn-800">
                  {hi ? "पास की दुकान से पूछ रहे हैं…" : "Asking nearby stores…"}
                </div>
                {currentOffering && (
                  <p className="text-[15px] text-warn-800">
                    {hi
                      ? `अभी: ${currentOffering.name}${currentOffering.seconds_left != null ? ` (${currentOffering.seconds_left} सेकंड)` : ""}`
                      : `Now: ${currentOffering.name}${currentOffering.seconds_left != null ? ` (${currentOffering.seconds_left}s)` : ""}`}
                  </p>
                )}
              </div>
              <Button variant="ghost" size="sm" loading={cancelling} onClick={handleCancelHold} className="-mr-2 -mt-1.5 text-warn-800 hover:bg-warn-100">
                {hi ? "रोकें" : "Stop"}
              </Button>
            </div>
          </Card>
        )}

        {activeHold && cancelError && <Notice tone="danger">{cancelError}</Notice>}

        {/* Headline */}
        <section className="space-y-2 px-1 pt-1">
          <h1 className="text-[28px] font-extrabold leading-[1.2] tracking-tight text-ink-900">
            {hi ? "दवा मुफ़्त या सस्ती कहाँ मिलेगी?" : "Where can you get your medicine free or cheaper?"}
          </h1>
          <p className="text-ink-600">
            {hi
              ? "पर्ची की फ़ोटो लें। हम सरकारी अस्पताल और जन औषधि केंद्र में वही दवा खोजेंगे।"
              : "Take a photo of your prescription. We find the same medicine at government hospitals and Jan Aushadhi Kendras."}
          </p>
        </section>

        {/* The one main action */}
        <Link
          href="/scan"
          className="group flex items-center gap-4 rounded-card bg-brand-700 p-5 text-white shadow-raised transition hover:bg-brand-800 active:scale-[0.99]"
        >
          <IconTile icon={Camera} tone="inverse" size="lg" />
          <span className="min-w-0 flex-1">
            <span className="block text-xl font-extrabold leading-tight">
              {hi ? "पर्ची की फ़ोटो लें" : "Take a photo"}
            </span>
            <span className="mt-0.5 block text-[15px] text-brand-100">
              {hi ? "डॉक्टर की पर्ची या दवा का पत्ता" : "Prescription or medicine strip"}
            </span>
          </span>
          <ChevronRight size={26} aria-hidden="true" className="shrink-0 opacity-80 transition group-hover:translate-x-0.5" />
        </Link>

        <Link
          href="/voice"
          className="group flex items-center gap-4 rounded-card border border-line bg-white p-4 shadow-card transition hover:border-brand-200 active:scale-[0.99]"
        >
          <IconTile icon={Mic} tone="brand" />
          <span className="min-w-0 flex-1">
            <span className="block text-lg font-bold leading-tight text-ink-900">
              {hi ? "बोलकर या लिखकर बताएँ" : "Speak or type the name"}
            </span>
            <span className="mt-0.5 block text-[15px] text-ink-600">
              {hi ? "हिंदी या अंग्रेज़ी में" : "In Hindi or English"}
            </span>
          </span>
          <ChevronRight size={22} aria-hidden="true" className="shrink-0 text-ink-500" />
        </Link>

        {/* Smaller ways back in */}
        <div className="grid grid-cols-2 gap-3">
          <Link
            href="/pickup"
            className="flex min-h-14 items-center gap-2.5 rounded-2xl border border-line bg-white px-3.5 py-3 font-semibold text-ink-900 shadow-card hover:border-brand-200"
          >
            <History size={20} className="shrink-0 text-brand-700" aria-hidden="true" />
            <span className="leading-tight">{hi ? "मेरी खोजें" : "My searches"}</span>
          </Link>
          <button
            type="button"
            aria-expanded={showTokenLookup}
            onClick={() => {
              setShowTokenLookup((v) => !v);
              setLookupError(null);
            }}
            className={cx(
              "flex min-h-14 items-center gap-2.5 rounded-2xl border bg-white px-3.5 py-3 text-left font-semibold text-ink-900 shadow-card hover:border-brand-200",
              showTokenLookup ? "border-brand-300" : "border-line"
            )}
          >
            <Ticket size={20} className="shrink-0 text-brand-700" aria-hidden="true" />
            <span className="leading-tight">{hi ? "टोकन से खोजें" : "Find my token"}</span>
          </button>
        </div>

        {showTokenLookup && (
          <Card className="space-y-3">
            <form onSubmit={handleLookupToken} className="flex gap-2">
              <label className="sr-only" htmlFor="token-q">
                {hi ? "टोकन" : "Token"}
              </label>
              <input
                id="token-q"
                type="text"
                inputMode="text"
                autoCapitalize="characters"
                autoComplete="off"
                value={tokenQuery}
                onChange={(e) => setTokenQuery(e.target.value)}
                placeholder="DK-7K3P"
                className="min-h-12 min-w-0 flex-1 rounded-control border-2 border-line-strong bg-white px-3.5 font-mono text-lg uppercase tracking-wider placeholder:text-ink-500 focus:border-brand-600 focus:outline-none"
              />
              <Button type="submit" icon={Search} loading={lookupLoading}>
                {hi ? "खोजें" : "Find"}
              </Button>
            </form>

            {lookupError && <Notice tone="danger">{lookupError}</Notice>}

            {lookedUpHold && (
              <div className="space-y-2 rounded-2xl border border-free-200 bg-free-50 p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-xl font-extrabold tracking-wider text-ink-900">
                    {lookedUpHold.token}
                  </span>
                  <Badge tone="free">{lookedUpHold.status}</Badge>
                </div>
                <div className="font-semibold text-ink-900">{lookedUpHold.store.name}</div>
                <ButtonLink
                  href={lookedUpHold.store.directions_url}
                  external
                  variant="secondary"
                  size="sm"
                  icon={Navigation}
                >
                  {hi ? "रास्ता देखें" : "Directions"}
                </ButtonLink>
              </div>
            )}
          </Card>
        )}

        {/* How we save money: the three levels, in order */}
        <section className="space-y-2.5 pt-2" aria-labelledby="levels-h">
          <SectionTitle>
            <span id="levels-h">{hi ? "हम ऐसे पैसे बचाते हैं" : "How we save you money"}</span>
          </SectionTitle>
          <ol className="divide-y divide-line overflow-hidden rounded-card border border-line bg-white shadow-card">
            {[
              {
                icon: Hospital,
                tone: "free" as const,
                title: hi ? "सरकारी अस्पताल" : "Government hospital",
                sub: hi ? "दवा मुफ़्त" : "Medicine is free",
                tag: hi ? "₹0" : "₹0",
              },
              {
                icon: Pill,
                tone: "brand" as const,
                title: hi ? "जन औषधि केंद्र" : "Jan Aushadhi Kendra",
                sub: hi ? "वही दवा, 80% तक सस्ती" : "Same medicine, up to 80% less",
                tag: null,
              },
              {
                icon: Tablets,
                tone: "neutral" as const,
                title: hi ? "सस्ता ब्रांड" : "Cheaper brand",
                sub: hi ? "वही दवा, वही ताक़त" : "Same medicine, same strength",
                tag: null,
              },
            ].map((row, i) => (
              <li key={row.title} className="flex items-center gap-3.5 px-4 py-3.5">
                <IconTile icon={row.icon} tone={row.tone} />
                <div className="min-w-0 flex-1">
                  <div className="font-bold leading-tight text-ink-900">
                    <span className="sr-only">{i + 1}. </span>
                    {row.title}
                  </div>
                  <div className="text-[15px] text-ink-600">{row.sub}</div>
                </div>
                {row.tag && <Badge tone="free-solid">{row.tag}</Badge>}
              </li>
            ))}
          </ol>
        </section>

        <Notice tone="neutral" icon={ShieldCheck}>
          {hi
            ? "दिल, थायरॉइड, मिर्गी या खून पतला करने की दवा हम कभी नहीं बदलते। आपकी फ़ोटो सेव नहीं होती।"
            : "We never switch heart, thyroid, seizure or blood-thinner medicines. Your photo is never saved."}
        </Notice>
      </Content>

      <footer className="mx-auto flex w-full max-w-md items-center justify-between gap-3 border-t border-line px-4 py-5 text-[15px] text-ink-500">
        <span>{hi ? "दवा-कवच · उत्तर प्रदेश" : "DavaKavach · Uttar Pradesh"}</span>
        <Link href="/store" className="inline-flex min-h-11 items-center gap-1 font-semibold text-brand-700 hover:underline">
          {hi ? "दुकानदार काउंटर" : "Store counter"}
          <ChevronRight size={18} aria-hidden="true" />
        </Link>
      </footer>
    </Screen>
  );
}
