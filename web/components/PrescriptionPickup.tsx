"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import type { LineResult } from "@/lib/levels";
import {
  CircleCheck,
  Clock,
  FileText,
  LocateFixed,
  Minus,
  Navigation,
  Plus,
  RotateCcw,
  Store,
  Ticket,
  X,
  Share2,
} from "lucide-react";
import { whatsappTokenUrl } from "@/lib/share";
import { Badge, Button, ButtonLink, IconTile, Notice, cx } from "@/components/ui";

type Lang = "hi" | "en";
type SearchItem = { drug_code: number; generic_name: string; unit_size: string | null; qty_packs: number; prescription_required: boolean };
type Pickup = { token: string; name: string; address: string | null; metres: number | null; is_demo: boolean;
  status: "active" | "collected" | "expired" | "unfulfilled"; expires_at: string; codes: number[]; released_codes: number[] };
type Search = { id: string; status: string; radius_km: number; deadline_at: string; items: SearchItem[];
  holds: Pickup[]; can_retry: boolean; approximate_location: boolean;
  queued_recovery_codes: number[]; active_recovery_codes: number[] };
type SearchLocation = { lat: number; lon: number } | { pincode: string };
type Action = "stop" | "retry";

const keyStorage = "davakavach.pickup-key";
const historyStorage = "davakavach.pickup-history";
const inputClass = "min-h-12 w-full rounded-control border-2 border-line-strong bg-white px-3.5 text-[17px] text-ink-900 placeholder:text-ink-500 focus:border-brand-600 focus:outline-none disabled:opacity-60";

function key() {
  const existing = localStorage.getItem(keyStorage);
  if (existing && /^[a-f0-9]{64}$/.test(existing)) return existing;
  const secret = Array.from(crypto.getRandomValues(new Uint8Array(32)), (value) => value.toString(16).padStart(2, "0")).join("");
  localStorage.setItem(keyStorage, secret);
  return secret;
}

function history() {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(historyStorage) ?? "[]");
    return Array.isArray(value) ? value.filter((id): id is string => typeof id === "string" && /^[a-f0-9-]{36}$/.test(id)) : [];
  } catch { return []; }
}

async function request(lang: Lang, id?: string, input?: object, signal?: AbortSignal): Promise<Search> {
  const response = await fetch(`/api/holds/requests${id ? `/${id}` : ""}`, {
    method: input ? "POST" : "GET", cache: "no-store", signal,
    headers: { "x-hold-key": key(), ...(input && { "content-type": "application/json" }) },
    body: input ? JSON.stringify(input) : undefined,
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error?.[`message_${lang}`]);
  return data;
}

export default function PrescriptionPickup({ lines = [], lang = "en" }: { lines?: LineResult[]; lang?: Lang }) {
  const tr = (en: string, hi: string) => lang === "hi" ? hi : en;
  const [ids, setIds] = useState<string[]>([]);
  const [id, setId] = useState<string | undefined>();
  const [search, setSearch] = useState<Search | null>(null);
  const [location, setLocation] = useState<SearchLocation | null>(null);
  const [locating, setLocating] = useState(false);
  const [pincode, setPincode] = useState("");
  const [packs, setPacks] = useState<Record<number, string>>({});
  const [excluded, setExcluded] = useState<number[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [confirmStop, setConfirmStop] = useState(false);
  const pendingCreate = useRef<string | null>(null);
  const requestVersion = useRef(0);
  const reviewLines = lines.map((line) => {
    const product = line.levels?.L2_jan_aushadhi;
    const choice = line.status === "matched" && !line.flags.locked && !line.levels?.locked && product?.hold_allowed && line.hold_ticket
      ? { number: line.line_no, ticket: line.hold_ticket, product } : null;
    return { line, choice };
  });
  const hasEligibleLines = reviewLines.some(({ choice }) => choice !== null);
  const selected = reviewLines.flatMap(({ choice }) => choice && !excluded.includes(choice.number) ? [choice] : []);
  const duplicates = new Set(selected.map((choice) => choice.product.drug_code)).size < selected.length;

  function cannotSendReason(line: LineResult) {
    if (line.status === "not_found") return tr("Check the medicine name above.", "ऊपर दवा का नाम जाँचें।");
    if (line.status !== "matched") return tr("Confirm the medicine above.", "ऊपर दवा की पुष्टि करें।");
    const product = line.levels?.L2_jan_aushadhi;
    if (line.flags.locked || line.levels?.locked || product?.hold_allowed === false) {
      return tr("This medicine can't be kept at a store.", "यह दवा दुकान पर रखवाई नहीं जा सकती।");
    }
    if (!product) return tr("No Jan Aushadhi pickup option is listed.", "जन औषधि से यह दवा लेने का विकल्प सूची में नहीं है।");
    return tr("Check this medicine again first.", "पहले इस दवा को फिर से जाँचें।");
  }

  useEffect(() => {
    const saved = history();
    setIds(saved);
    if (saved.length && !lines.length) setId(saved[0]);
    // On a fresh prescription, start with that prescription's form.
    // Later line edits should keep the pickup currently displayed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!id) return;
    let controller: AbortController | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;
    async function refresh() {
      controller = new AbortController();
      const version = requestVersion.current;
      let delay = 3000;
      try {
        const next = await request(lang, id, undefined, controller.signal);
        if (!stopped && requestVersion.current === version) {
          setSearch(next);
          setError("");
        }
        if (next.status !== "waiting") delay = 12000;
      } catch (error) {
        if (!stopped && requestVersion.current === version) setError((error as Error).message ||
          (lang === "hi" ? "खोज नहीं खुल सकी।" : "Could not refresh the search."));
      } finally {
        if (!stopped) timer = setTimeout(refresh, delay);
      }
    }
    void refresh();
    return () => {
      stopped = true;
      controller?.abort();
      clearTimeout(timer);
    };
  }, [id, lang]);

  function gps() {
    setError("");
    if (!navigator.geolocation) {
      setError(tr("Location is unavailable. Enter your PIN code.", "स्थान उपलब्ध नहीं है। पिन कोड डालें।"));
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(({ coords }) => {
      setLocation({ lat: coords.latitude, lon: coords.longitude });
      setPincode("");
      setLocating(false);
    }, () => {
      setLocating(false);
      setError(tr("Location is unavailable. Enter your PIN code.", "स्थान उपलब्ध नहीं है। पिन कोड डालें।"));
    }, { timeout: 8000, maximumAge: 60000 });
  }

  async function start(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if ((!location && !/^[1-9]\d{5}$/.test(pincode)) || !selected.length || selected.length > 5 || duplicates) return;
    const requestId = pendingCreate.current ?? crypto.randomUUID();
    pendingCreate.current = requestId;
    setBusy(true);
    setError("");
    try {
      const created = await request(lang, undefined, { request_id: requestId,
        location: location ?? { pincode }, items: selected.map(({ ticket, number }) => ({ ticket, qty_packs: Number(packs[number] ?? 1) })) });
      const latest = [created.id, ...history().filter((saved) => saved !== created.id)].slice(0, 8);
      localStorage.setItem(historyStorage, JSON.stringify(latest));
      setIds(latest);
      setSearch(created);
      setId(created.id);
      pendingCreate.current = null;
    } catch (error) {
      setError((error as Error).message || tr("Could not start the search.", "खोज शुरू नहीं हुई।"));
    } finally { setBusy(false); }
  }

  async function act(action: Action) {
    if (!id) return;
    setBusy(true);
    setError("");
    requestVersion.current++;
    try { setSearch(await request(lang, id, { action })); }
    catch (error) { setError((error as Error).message || tr("Could not update the search.", "खोज अपडेट नहीं हुई।")); }
    finally { requestVersion.current++; setBusy(false); }
  }

  if (!lines.length && !ids.length) return null;
  const items = new Map(search?.items.map((item) => [item.drug_code, item]));
  const filled = new Set(search?.holds.filter((hold) => ["active", "collected"].includes(hold.status)).flatMap((hold) => hold.codes));
  const open = search?.status === "waiting";
  const missing = search?.items.filter((item) => !filled.has(item.drug_code)) ?? [];
  const hasReleased = Boolean(search?.holds.some((hold) => hold.released_codes.length || hold.status === "expired"));
  const activeRecovery = (search?.active_recovery_codes ?? []).filter((code) => !filled.has(code));
  const queuedRecovery = search?.queued_recovery_codes ?? [];
  const missingAfterRelease = missing.some((item) => search?.holds.some((hold) => hold.released_codes.includes(item.drug_code)));
  const clock = (value: string) => new Date(value).toLocaleTimeString(lang === "hi" ? "hi-IN" : "en-IN", {
    hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata",
  });
  const itemNames = (codes: number[]) => codes.map((code) => items.get(code)?.generic_name).filter(Boolean).join(", ");

  const packCount = (number: number) => Math.min(5, Math.max(1, Number(packs[number] ?? 1) || 1));
  const setPackCount = (number: number, next: number) =>
    setPacks({ ...packs, [number]: String(Math.min(5, Math.max(1, next))) });
  const directions = (hold: Pickup) =>
    `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([hold.name, hold.address].filter(Boolean).join(", "))}`;
  const total = search?.items.length ?? 0;

  return <section id="pharmacy-pickup" aria-labelledby="pharmacy-pickup-heading" tabIndex={-1}
    className="scroll-mt-20 space-y-4 rounded-card border border-line bg-card p-4 text-ink-900 shadow-card">
    <div className="flex items-start gap-3">
      <IconTile icon={Ticket} tone="brand" />
      <div className="min-w-0">
        <h2 id="pharmacy-pickup-heading" className="text-lg font-bold leading-tight">{tr("Keep medicine for me", "दवा रखवाएँ")}</h2>
        <p className="text-[15px] text-ink-600">{tr("We ask nearby Jan Aushadhi stores. When one says yes, you get a token.",
          "पास की जन औषधि दुकानों से पूछेंगे। हाँ कहने पर आपको टोकन मिलेगा।")}</p>
      </div>
    </div>

    {ids.length > 0 && <label className="block space-y-1.5">
      <span className="block text-[15px] font-semibold text-ink-700">{tr("Your searches", "आपकी खोजें")}</span>
      <select className={inputClass} disabled={busy} value={id ?? ""} onChange={(event) => {
        setSearch(null);
        setError("");
        setConfirmStop(false);
        setId(event.target.value || undefined);
      }}>
        <option value="">{lines.length ? tr("This prescription", "यह पर्ची") : tr("Choose a search", "खोज चुनें")}</option>
        {ids.map((saved, index) => <option key={saved} value={saved}>{index === 0 ? tr("Latest search", "सबसे नई खोज") :
          tr(`Earlier search ${index}`, `पहले की खोज ${index}`)} · {saved.slice(0, 6)}</option>)}
      </select>
    </label>}

    {error && <Notice tone="danger">{error}</Notice>}

    {!id && lines.length > 0 && <form className="space-y-4" onSubmit={start}>
      <fieldset className="space-y-2.5">
        <legend className="mb-1 text-[15px] font-bold text-ink-900">{tr("Which medicines?", "कौन-सी दवा रखवानी है?")}</legend>
        <p role="status" className="text-sm text-ink-500">
          {tr(`${selected.length} of ${lines.length} selected`, `${lines.length} में से ${selected.length} चुनी गईं`)}
        </p>
        <ul className="space-y-2">
          {reviewLines.map(({ line, choice }) => {
            const number = line.line_no;
            const product = choice?.product;
            const medicineName = line.medicine?.prescribed_brand?.name || line.read_as || product?.generic_name ||
              (line.status === "matched" && (lang === "hi" ? line.medicine?.display_hi : line.medicine?.display_en)) ||
              tr("Medicine name needs review", "दवा का नाम जाँचें");
            const pickupDetails = product && [product.generic_name !== medicineName && product.generic_name, product.unit_size].filter(Boolean).join(" · ");
            const checked = Boolean(choice && !excluded.includes(number));
            const checkId = `pickup-line-${number}`;
            return <li key={number} className={cx("rounded-2xl border-2 p-3.5 transition",
              checked ? "border-brand-200 bg-brand-50" : "border-line bg-white")}>
              <div className="flex items-start gap-3">
                {choice ? <input id={checkId} className="mt-0.5 h-6 w-6 shrink-0 accent-brand-700" type="checkbox" checked={checked} disabled={busy}
                  onChange={(event) => setExcluded(event.target.checked ? excluded.filter((value) => value !== number) : [...excluded, number])} />
                  : <span aria-hidden="true" className="mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-md bg-ink-900/[0.06] text-ink-500"><X size={14} strokeWidth={3} /></span>}
                <div className="min-w-0 flex-1 space-y-0.5 break-words">
                  {choice ? <label htmlFor={checkId} className="block font-bold leading-snug">{medicineName}</label>
                    : <p className="font-bold leading-snug">{medicineName}</p>}
                  {pickupDetails && <p className="text-sm text-ink-600">{pickupDetails}</p>}
                  <p className={cx("text-sm", checked ? "font-semibold text-brand-700" : "text-ink-500")}>
                    {checked ? tr("Will ask stores", "दुकान से पूछेंगे") : choice ? tr("Not included", "शामिल नहीं") : cannotSendReason(line)}
                  </p>
                </div>
              </div>
              {choice && <div className="mt-3 flex items-center justify-between gap-3 pl-9">
                <span className="text-[15px] font-semibold text-ink-700">{tr("Packs", "पैक")}</span>
                <div className="flex items-center gap-1.5">
                  <button type="button" aria-label={tr("One pack less", "एक पैक कम")} disabled={!checked || busy || packCount(number) <= 1}
                    onClick={() => setPackCount(number, packCount(number) - 1)}
                    className="grid h-11 w-11 place-items-center rounded-full border-2 border-line-strong bg-white text-ink-900 disabled:opacity-40">
                    <Minus size={18} aria-hidden="true" />
                  </button>
                  <input className="tabular h-11 w-14 rounded-control border-2 border-line-strong bg-white text-center text-lg font-bold text-ink-900 focus:border-brand-600 focus:outline-none disabled:opacity-60"
                    aria-label={tr(`Packs of ${medicineName}`, `${medicineName} के पैक`)}
                    type="number" inputMode="numeric" min="1" max="5" disabled={!checked || busy} required value={packs[number] ?? "1"}
                    onChange={(event) => setPacks({ ...packs, [number]: event.target.value })} />
                  <button type="button" aria-label={tr("One pack more", "एक पैक ज़्यादा")} disabled={!checked || busy || packCount(number) >= 5}
                    onClick={() => setPackCount(number, packCount(number) + 1)}
                    className="grid h-11 w-11 place-items-center rounded-full border-2 border-line-strong bg-white text-ink-900 disabled:opacity-40">
                    <Plus size={18} aria-hidden="true" />
                  </button>
                </div>
              </div>}
            </li>;
          })}
        </ul>
        {duplicates && <Notice tone="danger">{tr("Select each medicine once and combine its packs on one line.", "एक दवा एक बार चुनें और उसके पैक एक जगह रखें।")}</Notice>}
        {selected.length > 5 && <Notice tone="danger">{tr("Choose up to five medicines per search.", "एक बार में पाँच दवाएँ चुनें।")}</Notice>}
      </fieldset>
      {hasEligibleLines && <>
        <div className="space-y-2.5">
          <p className="text-[15px] font-bold text-ink-900">{tr("Where are you?", "आप कहाँ हैं?")}</p>
          {location && "lat" in location ? (
            <div className="flex items-center justify-between gap-2 rounded-2xl border border-free-200 bg-free-50 px-3.5 py-2.5 text-[15px] text-free-800">
              <span className="flex items-center gap-2 font-semibold">
                <CircleCheck size={18} aria-hidden="true" />
                {tr("Using your current location", "आपकी अभी की जगह चुनी गई")}
              </span>
              <button type="button" className="min-h-11 shrink-0 px-1 font-semibold underline underline-offset-2" onClick={() => setLocation(null)}>
                {tr("Type PIN", "पिन कोड लिखें")}
              </button>
            </div>
          ) : (
            <Button variant="secondary" full icon={LocateFixed} loading={locating} onClick={gps}>
              {locating ? tr("Finding you…", "जगह खोज रहे हैं…") : tr("Use my location", "मेरी जगह चुनें")}
            </Button>
          )}
          <label className="block space-y-1.5">
            <span className="block text-sm text-ink-600">{location ? tr("Or type your PIN code", "या पिन कोड लिखें") : tr("Or type your PIN code", "या अपना पिन कोड लिखें")}</span>
            <input className={cx(inputClass, "tabular tracking-wider")} inputMode="numeric" autoComplete="postal-code" maxLength={6} pattern="[1-9][0-9]{5}" value={pincode}
              placeholder="226002"
              required={!location} onChange={(event) => { setLocation(null); setPincode(event.target.value); }} />
          </label>
        </div>
        <Button type="submit" size="lg" full icon={Store} loading={busy} disabled={locating || !selected.length || selected.length > 5 || duplicates}>
          {busy ? tr("Starting…", "शुरू हो रहा है…") : tr("Ask nearby stores", "पास की दुकानों से पूछें")}
        </Button>
      </>}
    </form>}

    {id && !search && !error && <p role="status" className="flex items-center gap-2 text-[15px] text-ink-600">
      <Clock size={18} aria-hidden="true" />{tr("Loading…", "खुल रहा है…")}
    </p>}

    {search && <>
      <div role="status" className="space-y-2 rounded-2xl bg-surface p-3.5 text-[15px] text-ink-700">
        <div className="flex items-center justify-between gap-2">
          <p className="font-bold text-ink-900">{tr(`${filled.size} of ${total} medicines kept or collected`, `${total} में से ${filled.size} दवाएँ रखी गईं या मिल गईं`)}</p>
          {open && <span className="relative flex h-3 w-3 shrink-0" aria-hidden="true">
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-warn-500 opacity-70" />
            <span className="relative inline-flex h-3 w-3 rounded-full bg-warn-500" />
          </span>}
        </div>
        <div className="h-2 overflow-hidden rounded-full bg-line" aria-hidden="true">
          <div className="h-full rounded-full bg-free-600 transition-all" style={{ width: `${total ? Math.round((filled.size / total) * 100) : 0}%` }} />
        </div>
        {open && activeRecovery.length > 0 && <p>{tr(`Looking within ${search.radius_km} km for another store for ${itemNames(activeRecovery)}.`,
          `${search.radius_km} किमी के भीतर ${itemNames(activeRecovery)} के लिए दूसरी दुकान खोज रहे हैं।`)}</p>}
        {open && activeRecovery.length === 0 && <p>{tr(`Asking stores within ${search.radius_km} km${search.approximate_location ? " of your PIN code area" : ""}${filled.size ? " for the remaining medicines" : ""}.`,
          filled.size ? `बाकी दवाओं के लिए ${search.radius_km} किमी के अंदर दुकानों से पूछ रहे हैं।` : `${search.radius_km} किमी के अंदर दुकानों से पूछ रहे हैं।`)}</p>}
        {queuedRecovery.length > 0 && <p>{tr(`Next, we'll look for another store for ${itemNames(queuedRecovery)}.`,
          `इसके बाद ${itemNames(queuedRecovery)} के लिए दूसरी दुकान खोजेंगे।`)}</p>}
        {search.status === "cancelled" && <p>{tr("Search stopped. Medicines already kept for you are still there.", "खोज रुक गई। पहले से रखी गई दवाएँ आपके लिए हैं।")}</p>}
        {search.status === "not_in_stock" && !missingAfterRelease && <p>{tr("The stores we asked don't have these medicines.", "जिन दुकानों से पूछा, उनके पास ये दवाएँ नहीं हैं।")}</p>}
        {!open && search.status !== "cancelled" && missingAfterRelease && <p>{tr("We couldn't find another store within 10 km for the medicines a store gave up.",
          "दुकान ने जो दवाएँ छोड़ीं, उनके लिए 10 किमी में दूसरी दुकान नहीं मिली।")}</p>}
        {(["held", "no_answer"].includes(search.status) && missing.length > 0 && !hasReleased) &&
          <p>{tr("No store within 10 km confirmed the remaining medicines.", "बाकी दवाओं के लिए 10 किमी में किसी दुकान ने हाँ नहीं कहा।")}</p>}
      </div>

      {search.holds.map((hold) => <article key={hold.token} className={cx("overflow-hidden rounded-2xl border-2",
        hold.status === "active" ? "border-free-200 bg-free-50" : "border-line bg-white")}>
        <div className="flex items-start gap-3 p-3.5">
          <IconTile icon={Store} tone={hold.status === "active" ? "free" : "neutral"} size="sm" />
          <div className="min-w-0 flex-1">
            <h3 className="font-bold leading-snug">{hold.name}</h3>
            {hold.address && <p className="text-sm text-ink-600">{hold.address}</p>}
            <div className="mt-1 flex flex-wrap gap-1.5">
              {hold.is_demo && <Badge tone="warn">{tr("Demo store", "डेमो दुकान")}</Badge>}
              {hold.status === "collected" && <Badge tone="free" icon={CircleCheck}>{tr("Collected", "दवा मिल गई")}</Badge>}
              {hold.status === "expired" && <Badge tone="neutral" icon={Clock}>{tr("Time over", "समय खत्म")}</Badge>}
              {hold.status === "unfulfilled" && <Badge tone="danger">{tr("Not given", "नहीं मिली")}</Badge>}
            </div>
          </div>
        </div>
        {hold.status === "active" && <div className="mx-3.5 mb-3.5 rounded-2xl border-2 border-dashed border-free-200 bg-white px-4 py-3 text-center">
          <div className="text-[15px] text-ink-600">{tr("Show this token at the counter", "काउंटर पर यह टोकन दिखाएँ")}</div>
          <div className="font-mono text-3xl font-extrabold tracking-[0.12em] text-ink-900">{hold.token}</div>
          <div className="mt-1 inline-flex items-center gap-1.5 text-[15px] font-semibold text-free-800">
            <Clock size={16} aria-hidden="true" />{tr(`Pick up by ${clock(hold.expires_at)}`, `${clock(hold.expires_at)} तक लें`)}
          </div>
        </div>}
        {hold.codes.length > 0 && <ul className="mx-3.5 mb-3.5 divide-y divide-line rounded-2xl bg-white px-3.5 text-[15px]">{hold.codes.map((code) => {
          const item = items.get(code);
          return item && <li key={code} className="flex items-center justify-between gap-3 py-2.5">
            <span className="min-w-0 truncate font-medium">{item.generic_name}</span>
            <span className="tabular shrink-0 text-ink-600">{item.qty_packs} {tr("pack", "पैक")}</span>
          </li>;
        })}</ul>}
        {hold.released_codes.length > 0 && <p className="mx-3.5 mb-3.5 text-sm text-ink-600">{tr("The store gave up", "दुकान ने छोड़ा")}: {itemNames(hold.released_codes)}</p>}
        {hold.status === "active" && <div className="space-y-2.5 px-3.5 pb-3.5">
          {hold.codes.some((code) => items.get(code)?.prescription_required) &&
            <Notice tone="warn" icon={FileText}>{tr("Bring the original prescription.", "असली पर्ची साथ लाएँ।")}</Notice>}
          <ButtonLink href={directions(hold)} external variant="success" full icon={Navigation}>
            {tr("Directions", "रास्ता देखें")}
          </ButtonLink>
          <ButtonLink href={whatsappTokenUrl(lang, { token: hold.token, store: hold.name, address: hold.address, until: clock(hold.expires_at), directions: directions(hold) })}
            external variant="secondary" full icon={Share2}>
            {tr("Send on WhatsApp", "WhatsApp पर भेजें")}
          </ButtonLink>
        </div>}
      </article>)}

      {missing.length > 0 && <div className="rounded-2xl border border-line bg-white p-3.5 text-[15px]">
        <p className="font-bold">{open ? tr("Still asking for", "अभी पूछ रहे हैं") : tr("Still missing", "अब भी बाकी")}</p>
        <ul className="mt-1 space-y-1 text-ink-700">{missing.map((item) => <li key={item.drug_code} className="flex items-center gap-2">
          <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-ink-500" aria-hidden="true" />{item.generic_name}
        </li>)}</ul>
      </div>}

      <div className="space-y-2">
        {open && (confirmStop ? <div className="space-y-2 rounded-2xl border border-line bg-white p-3.5">
          <p className="text-[15px] font-semibold">{tr("Stop asking stores? Medicines already kept stay kept.", "दुकानों से पूछना रोकें? जो दवा रखी जा चुकी है, वह रहेगी।")}</p>
          <div className="flex gap-2">
            <Button variant="danger" className="flex-1" loading={busy} onClick={() => { setConfirmStop(false); void act("stop"); }}>
              {tr("Yes, stop", "हाँ, रोकें")}
            </Button>
            <Button variant="secondary" className="flex-1" onClick={() => setConfirmStop(false)}>{tr("No", "नहीं")}</Button>
          </div>
        </div> : <Button variant="secondary" full disabled={busy} onClick={() => setConfirmStop(true)}>
          {tr("Stop asking stores", "दुकानों से पूछना रोकें")}
        </Button>)}
        {!open && search.can_retry && missing.length > 0 && <Button full size="lg" icon={RotateCcw} loading={busy} onClick={() => void act("retry")}>
          {tr("Ask again for missing medicines", "बाकी दवाएँ फिर से पूछें")}
        </Button>}
      </div>
    </>}
  </section>;
}
