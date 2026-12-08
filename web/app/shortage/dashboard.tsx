"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { GeoJSON as GeoJSONLayer, Map as LeafletMap } from "leaflet";
import { ArrowLeft, Download, LogOut, TrendingUp, Volume2 } from "lucide-react";
import { Logo } from "@/components/ui";
import { useLang, type Lang } from "@/lib/useLang";
type Trend = "rising" | "falling" | "steady";
interface Row {
  rank: number; district: string; salt_key: string; name: string; asked: number; not_in_stock: number;
  shortage_rate: number; demand: number; essential: boolean; high_risk: boolean; priority: number;
  level: "high" | "medium" | "low"; trend: Trend; rate_7d: number; rate_prev: number; kendras_short: number;
}
interface Cell { district: string; asked: number; not_in_stock: number; shortage_rate: number; worst_rate: number; worst_medicine: string | null; level: string; top: { name: string; trend: Trend }[]; rising: number }
interface Day { day: string; asked: number; not_in_stock: number }
interface Totals { asked: number; not_in_stock: number; includes_simulated: boolean; simulated_share: number }
interface Summary { generated_at: string; window_days: number; totals: Totals; districts: Cell[]; top: Row[]; rising: Row[]; daily: Day[]; medicines: { salt_key: string; name: string }[] }
interface Detail { district: string; window_days: number; totals: Totals; medicines: Row[]; kendras: { name: string; code: string; is_demo: boolean; asked: number; not_in_stock: number }[]; daily: Day[] }

const T = {
  title: { hi: "दवा की कमी · उत्तर प्रदेश", en: "Medicine shortages · Uttar Pradesh" },
  sub: { hi: "Jan Aushadhi Kendras के \"स्टॉक में नहीं\" जवाबों से, ज़िला और दवा के अनुसार", en: "From Jan Aushadhi Kendra \"not in stock\" answers, by district and medicine" },
  days: { hi: "दिन", en: "days" },
  allMeds: { hi: "सभी दवाएँ", en: "All medicines" },
  listen: { hi: "सारांश सुनें", en: "Listen to summary" },
  export: { hi: "CSV", en: "CSV" },
  sim: { hi: "नमूना डेटा", en: "Simulated data" },
  kicker: { hi: "दवा-कवच · सरकारी डैशबोर्ड", en: "DavaKavach · Government dashboard" },
  kChecks: { hi: "स्टॉक जाँच", en: "Stock checks" },
  kNot: { hi: "दवा नहीं मिली", en: "Not in stock" },
  kRate: { hi: "कमी दर", en: "Shortage rate" },
  kRising: { hi: "बढ़ती कमी", en: "Rising shortages" },
  kDistricts: { hi: "ज़िलों में", en: "districts" },
  upto: { hi: "तक का डेटा", en: "data up to" },
  checks: { hi: "स्टॉक जाँच", en: "stock checks" },
  notIn: { hi: "बार दवा नहीं मिली", en: "times not in stock" },
  map: { hi: "ज़िलेवार कमी", en: "Shortage by district" },
  mapSub: { hi: "रंग = ज़िले की सबसे ज़्यादा कमी वाली दवा", en: "colour = the district's worst medicine" },
  top: { hi: "सबसे ज़रूरी कमी (रैंकिंग)", en: "Most urgent shortages (ranked)" },
  rising: { hi: "बढ़ती कमी", en: "Rising shortages" },
  risingNone: { hi: "अभी कोई बढ़ती कमी नहीं", en: "No rising shortages right now" },
  daily: { hi: "रोज़ \"स्टॉक में नहीं\"", en: "\"Not in stock\" per day" },
  med: { hi: "दवा", en: "Medicine" },
  district: { hi: "ज़िला", en: "District" },
  priority: { hi: "प्राथमिकता", en: "Priority" },
  rate: { hi: "नहीं मिली", en: "Not in stock" },
  trend: { hi: "रुझान", en: "Trend" },
  essential: { hi: "मुफ़्त सूची", en: "Free list" },
  highRisk: { hi: "बदल नहीं सकते", en: "Can't switch" },
  kendras: { hi: "सबसे ज़्यादा कमी वाले Kendra", en: "Kendras reporting most shortages" },
  back: { hi: "ज़ूम आउट: पूरा उत्तर प्रदेश", en: "Zoom out: all of Uttar Pradesh" },
  distRank: { hi: "ज़िले, सबसे ज़्यादा कमी पहले", en: "Districts, most shortage first" },
  distRankSub: { hi: "ज़िले पर क्लिक करें, नक्शा वहाँ ज़ूम होगा", en: "click a district to zoom the map in" },
  worst: { hi: "सबसे ज़्यादा कमी वाली दवा", en: "Worst medicine" },
  allNot: { hi: "कुल नहीं मिली", en: "All not in stock" },
  of: { hi: "में से", en: "of" },
  none: { hi: "इस अवधि में कोई कमी दर्ज नहीं", en: "No shortages recorded in this period" },
  how: { hi: "रैंकिंग कैसे बनती है", en: "How the ranking works" },
  login: { hi: "अधिकारी लॉग इन", en: "Officer sign in" },
  key: { hi: "अधिकारी कुंजी", en: "Officer key" },
  signIn: { hi: "लॉग इन", en: "Sign in" },
  loading: { hi: "लोड हो रहा है…", en: "Loading…" },
  failed: { hi: "डेटा नहीं मिल सका। दोबारा कोशिश करें।", en: "Could not load data. Try again." },
  signOut: { hi: "लॉग आउट", en: "Sign out" },
} satisfies Record<string, Record<Lang, string>>;

const trendIcon: Record<Trend, string> = { rising: "↑", falling: "↓", steady: "→" };
const trendText: Record<Trend, Record<Lang, string>> = {
  rising: { hi: "बढ़ रही", en: "rising" }, falling: { hi: "घट रही", en: "falling" }, steady: { hi: "स्थिर", en: "steady" },
};
const pct = (n: number) => `${Math.round(n * 100)}%`;

const SCALE = [
  { max: 0.1, color: "#dcefe3", label: "< 10%" },
  { max: 0.2, color: "#a6d9b5", label: "10–20%" },
  { max: 0.3, color: "#fcd38a", label: "20–30%" },
  { max: 0.4, color: "#f79009", label: "30–40%" },
  { max: 2, color: "#d92d20", label: "≥ 40%" },
];
const colorFor = (rate: number | undefined) => (rate === undefined ? "#eef1f0" : SCALE.find((s) => rate < s.max)!.color);

/** Clickable table rows that also work with Tab + Enter/Space and screen readers. */
function rowKeys(action: () => void, selected?: boolean) {
  return {
    onClick: action,
    tabIndex: 0,
    role: "button" as const,
    "aria-pressed": selected,
    onKeyDown: (e: React.KeyboardEvent) => {
      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); action(); }
    },
  };
}

async function getJson<T>(url: string): Promise<{ status: number; data?: T }> {
  const res = await fetch(url, { cache: "no-store", credentials: "same-origin" });
  return { status: res.status, data: res.ok ? ((await res.json()) as T) : undefined };
}

export default function ShortageDashboard() {
  const [lang, setLang] = useLang("hi");
  const [days, setDays] = useState(7);
  const [saltKey, setSaltKey] = useState("");
  const [district, setDistrict] = useState<string | null>(null);
  const [auth, setAuth] = useState<"unknown" | "needed" | "ok">("unknown");
  const [summary, setSummary] = useState<Summary | null>(null);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [error, setError] = useState("");
  const t = useCallback((k: keyof typeof T) => T[k][lang], [lang]);

  const load = useCallback(async () => {
    setError("");
    const q = new URLSearchParams({ days: String(days) });
    if (saltKey) q.set("salt_key", saltKey);
    try {
      const res = await getJson<Summary>(`/api/shortage/summary?${q}`);
      if (res.status === 401) return setAuth("needed");
      if (!res.data) throw new Error("failed");
      setAuth("ok");
      setSummary(res.data);
    } catch {
      setError("failed");
    }
  }, [days, saltKey]);

  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    if (!district || auth !== "ok") { setDetail(null); return; }
    let live = true;
    getJson<Detail>(`/api/shortage/district/${encodeURIComponent(district)}?days=${days}`)
      .then((r) => { if (live) setDetail(r.data ?? null); })
      .catch(() => live && setDetail(null));
    return () => { live = false; };
  }, [district, days, auth]);

  if (auth === "needed") return <Login lang={lang} setLang={setLang} onDone={() => { setAuth("unknown"); void load(); }} />;

  const totals = detail?.totals ?? summary?.totals;
  const rows = detail ? detail.medicines : summary?.top ?? [];
  const daily = detail?.daily ?? summary?.daily ?? [];
  const districts = summary?.districts ?? [];
  const distPos = district ? districts.findIndex((c) => c.district === district) + 1 : 0;

  function speak() {
    if (!summary || typeof window === "undefined" || !window.speechSynthesis) return;
    const first = rows[0];
    const n = totals?.not_in_stock ?? 0;
    const where = detail ? detail.district : first?.district;
    const text = lang === "hi"
      ? `पिछले ${days} दिनों में ${where && detail ? where + " में " : ""}${n} बार दवा स्टॉक में नहीं मिली।` +
        (first ? ` सबसे ज़रूरी कमी: ${first.district} में ${first.name}, ${trendText[first.trend].hi}।` : "")
      : `In the last ${days} days${detail ? " in " + detail.district : ""}, medicines were not in stock ${n} times.` +
        (first ? ` Most urgent: ${first.name} in ${first.district}, ${trendText[first.trend].en}.` : "");
    const u = new SpeechSynthesisUtterance(text);
    u.lang = lang === "hi" ? "hi-IN" : "en-IN";
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(u);
  }

  const exportUrl = `/api/shortage/export?days=${days}${saltKey ? `&salt_key=${encodeURIComponent(saltKey)}` : ""}`;

  return (
    <main>
      <header className="top">
        <div className="titleblock">
          <span className="logo-wrap"><Logo size={36} /></span>
          <div>
          <span className="kicker">{t("kicker")}</span>
          <h1>{detail ? `${detail.district} · ${days} ${t("days")}` : t("title")}</h1>
          {detail && distPos > 0 && <p><b>#{distPos}</b> {lang === "hi" ? `(${districts.length} ज़िलों ${t("of")}, सबसे ज़्यादा कमी के अनुसार)` : `of ${districts.length} districts by shortage`}</p>}
          <p>{t("sub")}</p>
          </div>
        </div>
        <div className="controls">
          <div className="seg" role="group" aria-label="days">
            {[7, 30].map((d) => (
              <button key={d} aria-pressed={days === d} onClick={() => setDays(d)}>{d} {t("days")}</button>
            ))}
          </div>
          <select aria-label={t("med")} value={saltKey} onChange={(e) => setSaltKey(e.target.value)}>
            <option value="">{t("allMeds")}</option>
            {(summary?.medicines ?? []).map((m) => <option key={m.salt_key} value={m.salt_key}>{m.name}</option>)}
          </select>
          <button className="btn" onClick={speak}><Volume2 size={18} aria-hidden="true" />{t("listen")}</button>
          <a className="btn ghost" href={exportUrl}><Download size={18} aria-hidden="true" />{t("export")}</a>
          <div className="seg" role="group" aria-label="भाषा / Language">
            <button aria-pressed={lang === "hi"} onClick={() => setLang("hi")}>हिंदी</button>
            <button aria-pressed={lang === "en"} onClick={() => setLang("en")}>EN</button>
          </div>
        </div>
      </header>

      <div className="strip">
        {totals?.includes_simulated && <span className="chip sim">{T.sim.hi} · {T.sim.en} ({totals.simulated_share < 1 && totals.simulated_share >= 0.995 ? ">99%" : pct(totals.simulated_share)})</span>}
        {summary && <span>{new Date(summary.generated_at).toLocaleString(lang === "hi" ? "hi-IN" : "en-IN", { dateStyle: "medium", timeStyle: "short" })} {t("upto")}</span>}
        {error && <span className="err">{t("failed")}</span>}
        {!summary && !error && <span>{t("loading")}</span>}
      </div>

      {totals && (
        <div className="kpis">
          <div className="kpi"><span className="label">{t("kChecks")}</span><span className="value">{totals.asked.toLocaleString("en-IN")}</span></div>
          <div className="kpi"><span className="label">{t("kNot")}</span><span className="value bad">{totals.not_in_stock.toLocaleString("en-IN")}</span></div>
          <div className="kpi"><span className="label">{t("kRate")}</span><span className="value">{totals.asked ? pct(totals.not_in_stock / totals.asked) : "-"}</span>
            {!detail && <span className="note">{districts.length} {t("kDistricts")}</span>}</div>
          <div className="kpi"><span className="label">{t("kRising")}</span><span className="value">{detail ? detail.medicines.filter((m) => m.trend === "rising").length : summary?.rising.length ?? 0}</span></div>
        </div>
      )}

      <div className="grid">
        <section className="card">
          {district && <button className="back" onClick={() => setDistrict(null)}><ArrowLeft size={18} aria-hidden="true" />{t("back")}</button>}
          <h2>{t("map")}<small>{t("mapSub")}</small></h2>
          <DistrictMap cells={districts} selected={district} onPick={setDistrict} lang={lang} />
          <div className="legend">
            {SCALE.map((s) => <span key={s.label}><i style={{ background: s.color }} />{s.label}</span>)}
            <span><i style={{ background: "#eef1f0" }} />{lang === "hi" ? "कम डेटा" : "too little data"}</span>
          </div>
          <h2 style={{ marginTop: "1.1rem" }}>{t("daily")}{detail && <small>{detail.district}</small>}</h2>
          <DailyChart days={daily} />
        </section>

        <div className="stack">
          <section className="card">
            <h2>{t("distRank")}<small>{t("distRankSub")}</small></h2>
            {districts.length === 0 ? <p className="empty">{t("none")}</p> : (
              <div className="dlist">
                <table>
                  <thead><tr><th>#</th><th>{t("district")}</th><th>{t("worst")}</th><th className="num">{t("rate")}</th><th className="num pcol">{t("allNot")}</th></tr></thead>
                  <tbody>
                    {districts.map((c, i) => (
                      <tr key={c.district} className={`click${c.district === district ? " sel" : ""}`} {...rowKeys(() => { setDistrict(c.district === district ? null : c.district); if (window.innerWidth < 900) document.getElementById("map")?.scrollIntoView({ behavior: "smooth", block: "center" }); }, c.district === district)}>
                        <td className="rank">{i + 1}</td>
                        <td><span className="dot" style={{ background: colorFor(c.worst_rate) }} /><b>{c.district}</b>{c.rising > 0 && <span className="tr-rising"> ↑{c.rising}</span>}</td>
                        <td>{c.worst_medicine ?? "-"}</td>
                        <td className="num"><b>{pct(c.worst_rate)}</b></td>
                        <td className="num pcol">{c.not_in_stock}/{c.asked}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section className="card">
            <h2>{t("top")}{detail && <small>{detail.district}</small>}</h2>
            {rows.length === 0 ? <p className="empty">{t("none")}</p> : (
              <table>
                <thead><tr><th>#</th><th>{t("med")}</th>{!detail && <th>{t("district")}</th>}<th className="pcol">{t("priority")}</th><th className="num">{t("rate")}</th><th>{t("trend")}</th></tr></thead>
                <tbody>
                  {rows.slice(0, 10).map((r, i) => (
                    <tr key={`${r.district}|${r.salt_key}`} className="click" {...rowKeys(() => setDistrict(r.district))}>
                      <td className="rank">{detail ? i + 1 : r.rank}</td>
                      <td><div className="med">{r.name}</div>
                        <div className="sub">{r.not_in_stock}/{r.asked} · {r.kendras_short} Kendra{r.demand ? ` · ${lang === "hi" ? "माँग" : "demand"} ${r.demand}` : ""}
                          {r.essential && <> <span className="chip tag">{t("essential")}</span></>}
                          {r.high_risk && <> <span className="chip tag">{t("highRisk")}</span></>}</div></td>
                      {!detail && <td>{r.district}</td>}
                      <td className="pcol" style={{ minWidth: "5rem" }}><div className="bar"><span style={{ width: `${r.priority}%` }} /></div><div className="sub">{r.priority}</div></td>
                      <td className="num">{pct(r.shortage_rate)}</td>
                      <td className={`tr-${r.trend}`} style={{ whiteSpace: "nowrap" }}><span aria-hidden="true">{trendIcon[r.trend]}</span> <span className="ttext">{trendText[r.trend][lang]}</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>

          {!detail ? (
            <section className="card">
              <h2>{t("rising")}<small>{lang === "hi" ? "पिछले 7 दिन बनाम उससे पहले के 28 दिन" : "last 7 days vs the 28 days before"}</small></h2>
              {(summary?.rising ?? []).length === 0 ? <p className="empty">{t("risingNone")}</p> :
                summary!.rising.slice(0, 4).map((r) => (
                  <button type="button" key={`${r.district}|${r.salt_key}`} className="alert" onClick={() => setDistrict(r.district)}>
                    <TrendingUp size={20} aria-hidden="true" />
                    <span><b>{r.name}</b> · {r.district} — {pct(r.rate_prev)} → <b className="tr-rising">{pct(r.rate_7d)}</b></span>
                  </button>
                ))}
            </section>
          ) : (
            <section className="card">
              <h2>{t("kendras")}</h2>
              {detail.kendras.length === 0 ? <p className="empty">{t("none")}</p> : (
                <table><tbody>
                  {detail.kendras.map((k) => (
                    <tr key={k.code}><td><div className="med">{k.name}</div>{(k.code !== k.name.split(" ").at(-1) || k.is_demo) && <div className="sub">{k.code}{k.is_demo ? (lang === "hi" ? " · नमूना" : " · simulated") : ""}</div>}</td>
                      <td className="num">{k.not_in_stock}/{k.asked}</td></tr>
                  ))}
                </tbody></table>
              )}
            </section>
          )}

        </div>
      </div>

      <section className="card how" style={{ marginTop: "1rem" }}>
        <h2>{t("how")}</h2>
        {lang === "hi" ? (
          <p>हर ज़िले और दवा के लिए: <code>कमी दर = (नहीं मिली + 10 × राज्य औसत) ÷ (जाँच + 10)</code>, ताकि 3 में से 2 जवाब 67% न दिखें। <code>प्राथमिकता = कमी दर × (1 + ln(1 + माँग)) × महत्व</code>। माँग = कितने मरीज़ों ने खोजा; महत्व = 1, +0.5 अगर दवा NHM मुफ़्त सूची में है, +0.5 अगर बदली नहीं जा सकती (जैसे थायरॉइड)। "बढ़ रही" = पिछले 7 दिन बनाम उससे पहले के 28 दिन में साफ़ उछाल (z ≥ 2) और कम से कम 3 बार नहीं मिली। 5 से कम जाँच नहीं दिखाई जाती। कोई निजी जानकारी नहीं।</p>
        ) : (
          <p>For each district and medicine: <code>shortage rate = (not in stock + 10 × state average) ÷ (checks + 10)</code>, so 2 answers out of 3 never show as 67%. <code>priority = shortage rate × (1 + ln(1 + demand)) × importance</code>. Demand = how many patients looked for it; importance = 1, +0.5 if the medicine is on the NHM free list, +0.5 if a patient cannot switch it (e.g. thyroid). "Rising" = a clear jump in the last 7 days vs the 28 days before (z-test, z ≥ 2) with at least 3 "not in stock" answers. Fewer than 5 checks are hidden. No personal data.</p>
        )}
        <button className="btn dark" onClick={async () => { await fetch("/api/shortage/logout", { method: "POST" }); setAuth("needed"); }}><LogOut size={18} aria-hidden="true" />{t("signOut")}</button>
      </section>
    </main>
  );
}

function DailyChart({ days }: { days: Day[] }) {
  const max = Math.max(1, ...days.map((d) => d.not_in_stock));
  return (
    <>
      <div className="chart">
        {days.map((d) => (
          <div key={d.day} className={d.not_in_stock ? "" : "ok"} style={{ height: `${Math.max(2, (d.not_in_stock / max) * 100)}%` }}
            title={`${d.day}: ${d.not_in_stock}/${d.asked}`} />
        ))}
      </div>
      <div className="axis"><span>{days[0]?.day.slice(5)}</span><span>{days.at(-1)?.day.slice(5)}</span></div>
    </>
  );
}

function DistrictMap({ cells, selected, onPick, lang }: { cells: Cell[]; selected: string | null; onPick: (d: string) => void; lang: Lang }) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<LeafletMap | null>(null);
  const layer = useRef<GeoJSONLayer | null>(null);
  const byName = useMemo(() => new Map(cells.map((c) => [c.district, c])), [cells]);
  const state = useRef({ byName, selected, onPick, lang });
  state.current = { byName, selected, onPick, lang };

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const L = (await import("leaflet")).default;
      if (cancelled || !box.current || map.current) return;
      const m = L.map(box.current, { zoomSnap: 0.25, attributionControl: true }).setView([27.0, 80.9], 6.25);
      map.current = m;
      m.attributionControl.addAttribution("District boundaries: india-maps-data");
      // The bundled district map also works on the local preview without a tile provider.
      const isLocal = ["localhost", "127.0.0.1", "[::1]"].includes(window.location.hostname);
      if (!isLocal) {
        const basemap = L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
          minZoom: 5,
          maxZoom: 12,
          referrerPolicy: "strict-origin-when-cross-origin",
          attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>',
        });
        basemap.once("tileerror", () => basemap.remove());
        basemap.addTo(m);
      }
      const geo = await fetch("/geo/up-districts.geojson").then((r) => r.json());
      if (cancelled) return;
      layer.current = L.geoJSON(geo, {
        style: () => ({}),
        onEachFeature: (f, l) => {
          l.on("click", () => state.current.onPick(f.properties.district));
          // Keep the 75 shapes out of the Tab order: the district list is the keyboard route.
          l.on("add", () => { const el = (l as unknown as { getElement?: () => Element | undefined }).getElement?.(); el?.setAttribute("tabindex", "-1"); el?.setAttribute("aria-hidden", "true"); });
        },
      }).addTo(m);
      m.fitBounds(layer.current.getBounds(), { padding: [8, 8] });
      restyle();
      zoomTo();
    })();
    return () => { cancelled = true; map.current?.remove(); map.current = null; layer.current = null; };
  }, []);

  function restyle() {
    const { byName: names, selected: sel, lang: lg } = state.current;
    layer.current?.eachLayer((l) => {
      const path = l as unknown as { feature: { properties: { district: string } }; setStyle: (s: object) => void; bindTooltip: (s: string, o: object) => void; unbindTooltip: () => void };
      const name = path.feature.properties.district;
      const c = names.get(name);
      path.setStyle({
        fillColor: colorFor(c?.worst_rate), fillOpacity: sel && sel !== name ? 0.3 : c ? 0.82 : 0.45,
        color: sel === name ? "#0b1f1c" : "#5f7772", weight: sel === name ? 3 : 0.8,
      });
      const tip = c
        ? `<b>${name}</b><br>${lg === "hi" ? "सबसे ज़्यादा कमी" : "Worst"}: ${c.worst_medicine ?? "-"} ${pct(c.worst_rate)}` +
          `<br>${lg === "hi" ? "सभी दवाएँ" : "All medicines"}: ${c.not_in_stock}/${c.asked} ${lg === "hi" ? "नहीं मिली" : "not in stock"}` +
          (c.top.length ? `<br>${c.top.map((x) => `${x.name} ${trendIcon[x.trend]}`).join("<br>")}` : "")
        : `<b>${name}</b><br>${lg === "hi" ? "कम डेटा" : "too little data"}`;
      path.unbindTooltip();
      path.bindTooltip(tip, { sticky: true, className: "dt" });
    });
  }

  function zoomTo() {
    const m = map.current, g = layer.current;
    if (!m || !g) return;
    const sel = state.current.selected;
    let target: { getBounds: () => import("leaflet").LatLngBounds } | null = null;
    g.eachLayer((l) => {
      const f = (l as unknown as { feature: { properties: { district: string } } }).feature;
      if (sel && f.properties.district === sel) target = l as unknown as typeof target;
    });
    if (target) m.flyToBounds((target as { getBounds: () => import("leaflet").LatLngBounds }).getBounds(), { padding: [24, 24], maxZoom: 10, duration: 0.6 });
    else m.flyToBounds(g.getBounds(), { padding: [8, 8], duration: 0.6 });
  }

  useEffect(() => { restyle(); }, [byName, selected, lang]);
  useEffect(() => { zoomTo(); }, [selected]);

  return <div id="map" ref={box} />;
}

function Login({ lang, setLang, onDone }: { lang: Lang; setLang: (l: Lang) => void; onDone: () => void }) {
  const [key, setKey] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setErr("");
    const res = await fetch("/api/shortage/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ key }) });
    setBusy(false);
    if (res.ok) return onDone();
    const data = await res.json().catch(() => null);
    setErr(data?.error?.[lang === "hi" ? "message_hi" : "message_en"] ?? T.failed[lang]);
  }
  return (
    <main>
      <form className="card login" onSubmit={submit}>
        <div className="login-head">
          <span style={{ display: "flex", alignItems: "center", gap: ".6rem" }}><Logo size={36} /><h2>{T.login[lang]}</h2></span>
          <div className="seg" role="group" aria-label="भाषा / Language">
            <button type="button" aria-pressed={lang === "hi"} onClick={() => setLang("hi")}>हिंदी</button>
            <button type="button" aria-pressed={lang === "en"} onClick={() => setLang("en")}>EN</button>
          </div>
        </div>
        <p className="sub">{T.title[lang]}</p>
        <label>{T.key[lang]}<input type="password" autoComplete="current-password" value={key} onChange={(e) => setKey(e.target.value)} /></label>
        {err && <p className="err">{err}</p>}
        <button className="btn dark" disabled={busy || !key}>{T.signIn[lang]}</button>
      </form>
    </main>
  );
}
