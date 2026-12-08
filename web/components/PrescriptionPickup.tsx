"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import type { LineResult } from "@/lib/levels";
import type { VoiceHoldStop, VoicePickupSummary } from "@/lib/plan-voice";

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
const inputClass = "rounded-lg border border-slate-300 bg-white px-3 py-2 text-slate-900";
const secondary = "rounded-lg border border-teal-300 bg-white px-3 py-2 text-sm font-semibold text-teal-900 disabled:opacity-50";
const primary = "rounded-lg bg-teal-700 px-3 py-2 text-sm font-semibold text-white disabled:opacity-50";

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

export default function PrescriptionPickup({
  lines = [],
  lang = "en",
  onHoldsChange,
  onPickupSummaryChange,
}: {
  lines?: LineResult[];
  lang?: Lang;
  onHoldsChange?: (holds: VoiceHoldStop[]) => void;
  onPickupSummaryChange?: (summary: VoicePickupSummary) => void;
}) {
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
      return tr("Pickup reservations are unavailable for this medicine.", "इस दवा के लिए होल्ड उपलब्ध नहीं है।");
    }
    if (!product) return tr("No Jan Aushadhi pickup option is listed.", "जन औषधि से यह दवा लेने का विकल्प सूची में नहीं है।");
    return tr("Check this medicine again before requesting a hold.", "होल्ड माँगने से पहले इस दवा को फिर से जाँचें।");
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

  useEffect(() => {
    if (!onHoldsChange && !onPickupSummaryChange) return;
    if (!search) {
      onHoldsChange?.([]);
      onPickupSummaryChange?.({ holds: [], missedMedicines: [], hasSearch: false });
      return;
    }
    const byCode = new Map(search.items.map((item) => [item.drug_code, item.generic_name]));
    const mapped: VoiceHoldStop[] = search.holds.map((hold) => ({
      token: hold.token,
      storeName: hold.name,
      medicines: hold.codes.map((c) => byCode.get(c)).filter((n): n is string => Boolean(n)),
      status: hold.status,
    }));
    const filledCodes = new Set(
      search.holds
        .filter((h) => h.status === "active" || h.status === "collected")
        .flatMap((h) => h.codes)
    );
    const missedMedicines = search.items
      .filter((item) => !filledCodes.has(item.drug_code))
      .map((item) => item.generic_name);
    onHoldsChange?.(mapped);
    onPickupSummaryChange?.({
      holds: mapped,
      missedMedicines,
      hasSearch: true,
    });
  }, [search, onHoldsChange, onPickupSummaryChange]);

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

  return <section id="pharmacy-pickup" aria-labelledby="pharmacy-pickup-heading" tabIndex={-1}
    className="scroll-mt-16 space-y-4 rounded-2xl border border-teal-200 bg-teal-50 p-4 text-slate-900">
    <h2 id="pharmacy-pickup-heading" className="text-base font-bold">{tr("Pharmacy pickup", "फ़ार्मेसी से दवा लें")}</h2>
    {ids.length > 0 && <label className="grid gap-1 text-sm font-medium">
      {tr("Recent searches", "हाल की खोजें")}
      <select className={inputClass} disabled={busy} value={id ?? ""} onChange={(event) => {
        setSearch(null);
        setError("");
        setId(event.target.value || undefined);
      }}>
        <option value="">{lines.length ? tr("Review current prescription", "मौजूदा पर्चा जाँचें") : tr("Choose a search", "खोज चुनें")}</option>
        {ids.map((saved, index) => <option key={saved} value={saved}>{index === 0 ? tr("Most recent", "सबसे हाल की") :
          tr(`Earlier search ${index}`, `पहले की खोज ${index}`)} · {saved.slice(0, 6)}</option>)}
      </select>
    </label>}
    {error && <p role="alert" className="text-sm text-rose-900">{error}</p>}
    {!id && lines.length > 0 && <form className="space-y-4" onSubmit={start}>
      <fieldset className="space-y-2">
        <legend className="text-sm font-semibold">{tr("Review all prescription lines", "पर्चे की सभी दवाएँ जाँचें")}</legend>
        <p role="status" className="text-sm font-medium">
          {tr(`${selected.length} of ${lines.length} lines selected for pharmacy search`, `${lines.length} में से ${selected.length} दवाएँ खोज के लिए चुनी गईं`)}
        </p>
        <ul className="space-y-2">
          {reviewLines.map(({ line, choice }) => {
            const number = line.line_no;
            const product = choice?.product;
            const medicineName = line.medicine?.prescribed_brand?.name || line.read_as || product?.generic_name ||
              (line.status === "matched" && (lang === "hi" ? line.medicine?.display_hi : line.medicine?.display_en)) ||
              tr("Medicine name needs review", "दवा का नाम जाँचें");
            const pickupDetails = product && [product.generic_name !== medicineName && product.generic_name, product.unit_size].filter(Boolean).join(" · ");
            const title = tr(`Line ${number} · ${medicineName}`, `पंक्ति ${number} · ${medicineName}`);
            const checked = Boolean(choice && !excluded.includes(number));
            return <li key={number} className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-teal-100 bg-white px-3 py-2 text-sm">
              <div className="min-w-0 flex-1 space-y-1 break-words">
                {choice ? <label className="flex items-start gap-2 font-semibold">
                  <input className="mt-1" type="checkbox" checked={checked} disabled={busy} onChange={(event) =>
                    setExcluded(event.target.checked ? excluded.filter((value) => value !== number) : [...excluded, number])} />
                  <span>{title}</span>
                </label> : <p className="font-semibold">{title}</p>}
                {pickupDetails && <p className="text-xs text-slate-700">{pickupDetails}</p>}
                <p className={`text-xs ${checked ? "text-teal-800" : "text-slate-700"}`}>
                  {checked ? tr("Included in search", "खोज में शामिल") : tr("Left out of search", "खोज में शामिल नहीं")}
                  {!choice && ` · ${cannotSendReason(line)}`}
                </p>
              </div>
              {choice && <label className="grid gap-1 text-xs text-slate-700">
                {tr("Packs", "पैक")}
                <input className={`${inputClass} w-17`} aria-label={tr(`Packs for line ${number}`, `पंक्ति ${number} के पैक`)}
                  type="number" min="1" max="5" disabled={!checked || busy} required value={packs[number] ?? "1"}
                  onChange={(event) => setPacks({ ...packs, [number]: event.target.value })} />
              </label>}
            </li>;
          })}
        </ul>
        {duplicates && <p className="text-sm text-rose-900">{tr("Select each medicine once and combine its packs on one line.", "एक दवा एक बार चुनें और उसके पैक एक पंक्ति में रखें।")}</p>}
        {selected.length > 5 && <p className="text-sm text-rose-900">{tr("Choose up to five medicines per search.", "एक बार में पाँच दवाएँ चुनें।")}</p>}
      </fieldset>
      {hasEligibleLines && <>
        <div className="space-y-2">
          <div className="flex flex-wrap items-end gap-2">
            <label className="grid gap-1 text-sm">{tr("Your PIN code", "आपका पिन कोड")}
              <input className={inputClass} inputMode="numeric" maxLength={6} pattern="[1-9][0-9]{5}" value={pincode}
                placeholder={location ? tr("Using GPS location", "GPS स्थान चुना गया") : "226002"}
                required={!location} onChange={(event) => { setLocation(null); setPincode(event.target.value); }} />
            </label>
            <button type="button" className={secondary} disabled={locating} onClick={gps}>
              {locating
                ? tr("Finding GPS…", "GPS खोज रहे हैं…")
                : location
                  ? tr("✓ Refresh GPS", "✓ GPS अपडेट करें")
                  : tr("📍 Use my location", "📍 मेरा स्थान चुनें")}
            </button>
          </div>
          {location && "lat" in location && (
            <div className="flex items-center justify-between gap-2 rounded-xl bg-emerald-50 border border-emerald-200 px-3 py-1.5 text-xs text-emerald-900">
              <span>
                📍{" "}
                {tr(
                  `Using current GPS (${location.lat.toFixed(3)}°N, ${location.lon.toFixed(3)}°E)`,
                  `वर्तमान GPS स्थान चुना गया (${location.lat.toFixed(3)}°N, ${location.lon.toFixed(3)}°E)`
                )}
              </span>
              <button
                type="button"
                className="underline font-semibold text-emerald-800"
                onClick={() => setLocation(null)}
              >
                {tr("Use PIN instead", "पिन कोड लिखें")}
              </button>
            </div>
          )}
        </div>
        <button className={primary} disabled={busy || locating || !selected.length || selected.length > 5 || duplicates}>
          {busy ? tr("Starting…", "शुरू हो रही है…") : tr("Ask nearby pharmacies", "पास की फ़ार्मेसी से पूछें")}
        </button>
      </>}
    </form>}
    {id && !search && !error && <p role="status" className="text-sm">{tr("Loading pickup plan…", "योजना लोड हो रही है…")}</p>}
    {search && <>
      <div role="status" className="space-y-1 text-sm">
        <p className="font-semibold">{tr(`${filled.size} of ${search.items.length} medicines reserved or collected`, `${search.items.length} में से ${filled.size} दवाएँ रखी गईं या मिल गईं`)}</p>
        {open && activeRecovery.length > 0 && <p>{tr(`Looking within ${search.radius_km} km for a replacement hold for ${itemNames(activeRecovery)}.`,
          `${search.radius_km} किमी के भीतर ${itemNames(activeRecovery)} के लिए नया होल्ड खोज रहे हैं।`)}</p>}
        {open && activeRecovery.length === 0 && <p>{tr(`Checking pharmacies within ${search.radius_km} km${search.approximate_location ? " of your PIN code area" : ""}${filled.size ? " for the remaining medicines" : ""}.`,
          filled.size ? `बाकी दवाओं के लिए ${search.radius_km} किमी के अंदर फ़ार्मेसी खोज रहे हैं।` : `${search.radius_km} किमी के अंदर फ़ार्मेसी खोज रहे हैं।`)}</p>}
        {queuedRecovery.length > 0 && <p>{tr(`We’ll look for a replacement hold for ${itemNames(queuedRecovery)} after the current search.`,
          `मौजूदा खोज के बाद ${itemNames(queuedRecovery)} के लिए नया होल्ड खोजेंगे।`)}</p>}
        {search.status === "cancelled" && <p>{tr("Search stopped. Your existing holds are still available.", "खोज रुक गई। पहले से रखी गई दवाएँ उपलब्ध हैं।")}</p>}
        {search.status === "not_in_stock" && !missingAfterRelease && <p>{tr("The pharmacies we contacted couldn’t fill your request.", "जिन फ़ार्मेसी से पूछा गया, वे दवाएँ नहीं दे सकीं।")}</p>}
        {!open && search.status !== "cancelled" && missingAfterRelease && <p>{tr("We couldn’t confirm a replacement hold for the released medicines within 10 km.",
          "हटाई गई दवाओं के लिए 10 किमी के भीतर नया होल्ड नहीं मिला।")}</p>}
        {(["held", "no_answer"].includes(search.status) && missing.length > 0 && !hasReleased) &&
          <p>{tr("We couldn’t confirm a hold for the remaining medicines within 10 km.", "बाकी दवाओं के लिए 10 किमी के भीतर होल्ड की पुष्टि नहीं हुई।")}</p>}
      </div>
      {search.holds.map((hold) => <article key={hold.token} className="space-y-1 rounded-xl border border-teal-200 bg-white p-3 text-sm">
        <h3 className="font-bold">{hold.name}{hold.is_demo ? ` · ${tr("Simulated", "सिम्युलेटेड")}` : ""}</h3>
        {hold.address && <p>{hold.address}</p>}
        {hold.status === "active" && <>
          <p>{tr("Pickup token", "दवा लेने का टोकन")} <strong className="font-mono">{hold.token}</strong> · {tr("Pick up by", "इस समय तक लें")} {clock(hold.expires_at)}</p>
          <a className="font-semibold text-teal-800 underline" target="_blank" rel="noreferrer"
            href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([hold.name, hold.address].filter(Boolean).join(", "))}`}>
            {tr("Directions", "रास्ता देखें")}
          </a>
        </>}
        {hold.status === "collected" && <p>{tr("Collected", "दवा मिल गई")}</p>}
        {hold.status === "expired" && <p>{tr("Hold expired", "होल्ड की अवधि समाप्त हुई")}</p>}
        {hold.codes.length > 0 && <ul className="list-disc pl-5">{hold.codes.map((code) => {
          const item = items.get(code);
          return item && <li key={code}>{item.generic_name} · {item.qty_packs} {tr("pack(s)", "पैक")}</li>;
        })}</ul>}
        {hold.released_codes.length > 0 && <p>{tr("Store released", "फ़ार्मेसी ने होल्ड हटाया")} · {itemNames(hold.released_codes)}</p>}
        {hold.status === "active" && hold.codes.some((code) => items.get(code)?.prescription_required) &&
          <p className="text-amber-900">{tr("Bring the original prescription.", "मूल पर्चा साथ लाएँ।")}</p>}
      </article>)}
      {missing.length > 0 && <div className="text-sm"><strong>{open ? tr("Awaiting a hold", "होल्ड की प्रतीक्षा") : tr("Still missing", "अब भी बाकी")}</strong>
        <ul className="list-disc pl-5">{missing.map((item) => <li key={item.drug_code}>{item.generic_name}</li>)}</ul></div>}
      <div className="flex flex-wrap gap-2">
        {open && <button disabled={busy} className={secondary} onClick={() => void act("stop")}>
          {tr("Stop searching, keep holds", "खोज रोकें, होल्ड रखें")}
        </button>}
        {!open && search.can_retry && missing.length > 0 && <button disabled={busy} className={primary} onClick={() => void act("retry")}>
          {tr("Search again for missing medicines", "बाकी दवाएँ फिर खोजें")}
        </button>}
      </div>
    </>}
  </section>;
}
