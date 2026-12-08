"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { BellRing, CircleCheck, ClipboardList, Inbox, LogOut, PackageCheck, Ticket, Volume2, VolumeX, Zap } from "lucide-react";
import { Logo } from "@/components/ui";
import { useLang } from "@/lib/useLang";
import { playStoreAlert } from "./alert-sound";
import PushToggle, { disableStorePush } from "./push-toggle";

type Item = { salt_key: string; generic_name: string; qty_packs: number; drug_code: number };
type Pending = { request_id: string; offer_id?: string; deadline_at: string; items: Item[]; prescription_required: boolean;
  cached_out_of_stock_keys?: string[] };
type Hold = { token: string; expires_at: string; items: Item[]; status?: string; prescription_required?: boolean; prescription_search?: boolean };
type Alerts = {
  store_uid: string; name: string; is_demo: boolean; pending: Pending[]; active_holds: Hold[]; server_time: string;
  accepting_searches: boolean; provisional_offers: { offer_id: string; expires_at: string; items: Item[] }[];
};

class StoreError extends Error {
  constructor(public code: string, text: string) { super(text); }
}

function message(error: unknown) {
  return (error instanceof StoreError && error.message)
    || "Could not complete the request. Try again. अनुरोध पूरा नहीं हुआ। फिर कोशिश करें।";
}

async function call<T>(path: string, data?: object): Promise<T> {
  const res = await fetch("/api/store/" + path, data === undefined ? { cache: "no-store" } : {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
  const result = await res.json();
  if (!res.ok) {
    const error = result.error;
    throw new StoreError(error.code, `${error.message_en} ${error.message_hi}`);
  }
  return result;
}

function clock(value: string) {
  return new Intl.DateTimeFormat("en-IN", {
    hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata",
  }).format(new Date(value));
}

function Items({ items }: { items: Item[] }) {
  return <ul className="items">{items.map((item, index) => (
    <li key={index}><span>{item.generic_name}</span><span className="qty">{item.qty_packs} pack{item.qty_packs === 1 ? "" : "s"} · पैक</span></li>
  ))}</ul>;
}

function Countdown({ seconds }: { seconds: number }) {
  return <span className={`countdown${seconds <= 15 ? " urgent" : ""}`} role="timer" aria-label={`${seconds} seconds left to reply`}>
    {seconds}<small>s</small>
  </span>;
}

function AlertHead({ seconds }: { seconds: number }) {
  return <div className="alert-head">
    <span className="alert-title"><BellRing size={24} aria-hidden="true" />New request · नया अनुरोध</span>
    <Countdown seconds={seconds} />
  </div>;
}

function RxNote({ children }: { children: React.ReactNode }) {
  return <p className="rx-note"><ClipboardList size={18} aria-hidden="true" />{children}</p>;
}

function RequestCard({ request, send, busy, seconds }: {
  request: Pending; send: (answer: object) => void; busy: boolean; seconds: number;
}) {
  const [missing, setMissing] = useState<string[]>([]);
  return (
    <article className="card alert-card">
      <AlertHead seconds={seconds} />
      <Items items={request.items} />
      {request.prescription_required && <RxNote>Check the original prescription at pickup. · पर्चा ज़रूर देखें।</RxNote>}
      {request.items.length > 1 && (
        <fieldset>
          <legend>Unavailable items · जो दवा नहीं है</legend>
          {[...new Map(request.items.map((item) => [item.salt_key, item])).values()].map((item) => (
            <label className="check" key={item.salt_key}>
              <input type="checkbox" checked={missing.includes(item.salt_key)}
                onChange={(e) => setMissing(e.target.checked
                  ? [...missing, item.salt_key] : missing.filter((key) => key !== item.salt_key))} />
              {item.generic_name}
            </label>
          ))}
        </fieldset>
      )}
      <div className="actions">
        <button className="yes big" disabled={busy} onClick={() => send({ answer: "yes" })}>
          <CircleCheck size={22} aria-hidden="true" />Yes, hold all · हाँ, रखें
        </button>
        <button className="secondary danger big" disabled={busy || (request.items.length > 1 && !missing.length)}
          onClick={() => send({ answer: "not_in_stock", ...(missing.length ? { missing_salt_keys: missing } : {}) })}>
          Out of stock · नहीं है
        </button>
      </div>
    </article>
  );
}

function AvailabilityCard({ request, busy, seconds, send }: {
  request: Pending; busy: boolean; seconds: number; send: (answer: object) => void;
}) {
  const [packs, setPacks] = useState<Record<number, string>>({});
  const [statusByCode, setStatusByCode] = useState<Record<number, "unchecked" | "in_stock" | "out_of_stock">>({});
  const allDecided = request.items.every((item) => {
    const st = statusByCode[item.drug_code] ?? "unchecked";
    if (st === "out_of_stock") return true;
    if (st === "in_stock") {
      const n = Number(packs[item.drug_code]);
      return Number.isInteger(n) && n >= 1;
    }
    return false;
  });

  return <form className="card alert-card" onSubmit={(event) => {
    event.preventDefault();
    if (!allDecided) return;
    send({ offer_id: request.offer_id, items: request.items.map((item) => ({
      drug_code: item.drug_code,
      on_hand_packs: statusByCode[item.drug_code] === "in_stock" ? Number(packs[item.drug_code]) : 0,
    })) });
  }}>
    <AlertHead seconds={seconds} />
    <fieldset>
      <legend>Medicines you can supply · उपलब्ध दवाएँ</legend>
      <div className="actions" style={{ marginBottom: "0.5rem" }}>
        <button
          type="button"
          className="secondary"
          disabled={busy}
          onClick={() => {
            const nextStatus: Record<number, "unchecked" | "in_stock" | "out_of_stock"> = {};
            const nextPacks: Record<number, string> = { ...packs };
            for (const item of request.items) {
              nextStatus[item.drug_code] = "in_stock";
              if (!nextPacks[item.drug_code]) {
                nextPacks[item.drug_code] = String(Math.max(item.qty_packs, 5));
              }
            }
            setStatusByCode(nextStatus);
            setPacks(nextPacks);
          }}
        >
          <Zap size={18} aria-hidden="true" />Mark all in stock · सभी उपलब्ध
        </button>
      </div>
      <p className="hint">Tap <strong>In stock</strong> (fills 5+ packs; change it if stock is low) or <strong>Out of stock</strong> for each medicine.</p>
      {request.items.map((item) => {
        const st = statusByCode[item.drug_code] ?? "unchecked";
        const previouslyOut = st !== "in_stock" && request.cached_out_of_stock_keys?.includes(item.salt_key);
        const hintId = `${request.offer_id}-${item.drug_code}-prior-stock`;
        const defaultQty = String(Math.max(item.qty_packs, 5));
        return <div key={item.drug_code} className="med-row">
          <div>
            <span className="name">{previouslyOut ? <s>{item.generic_name}</s> : item.generic_name}</span> · {item.qty_packs} pack{item.qty_packs === 1 ? "" : "s"} requested
          </div>
          <small className="meta">{item.salt_key} · Code {item.drug_code}</small>
          {previouslyOut && <p id={hintId}><small>Previously out of stock. Choose In Stock if restocked. · पहले स्टॉक में नहीं थी।</small></p>}
          <div className="actions" style={{ marginTop: "0.4rem" }}>
            <button
              type="button"
              className={st === "in_stock" ? "yes" : "secondary"}
              aria-pressed={st === "in_stock"}
              onClick={() => {
                setStatusByCode({ ...statusByCode, [item.drug_code]: "in_stock" });
                if (!packs[item.drug_code]) {
                  setPacks({ ...packs, [item.drug_code]: defaultQty });
                }
              }}
            >
              <CircleCheck size={18} aria-hidden="true" />In stock · उपलब्ध
            </button>
            <button
              type="button"
              className={st === "out_of_stock" ? "danger-button" : "secondary"}
              aria-pressed={st === "out_of_stock"}
              onClick={() => setStatusByCode({ ...statusByCode, [item.drug_code]: "out_of_stock" })}
            >
              Out of stock · नहीं है
            </button>
          </div>
          {st === "in_stock" && <div style={{ marginTop: "0.6rem" }}>
            <label>Total packs on hand (including reserved) · कुल पैक
              <input type="number" min="1" max="100000" step="1" inputMode="numeric" required
                value={packs[item.drug_code] ?? defaultQty}
                onChange={(event) => setPacks({ ...packs, [item.drug_code]: event.target.value })} />
            </label>
            <div className="actions" style={{ marginTop: "0.25rem" }}>
              {[item.qty_packs, 5, 10].filter((v, i, arr) => arr.indexOf(v) === i).map((preset) => (
                <button
                  key={preset}
                  type="button"
                  className="secondary small"
                  onClick={() => setPacks({ ...packs, [item.drug_code]: String(preset) })}
                >
                  {preset} packs
                </button>
              ))}
            </div>
          </div>}
        </div>;
      })}
    </fieldset>
    {request.prescription_required && <RxNote>Check the original prescription at pickup. · पर्चा ज़रूर देखें।</RxNote>}
    <button className="big full" disabled={busy || !allDecided}>
      {allDecided ? "Send availability · उपलब्धता भेजें" : "Mark all items above · सभी दवाएँ चुनें"}
    </button>
  </form>;
}

export default function StoreCounter({ operatorToken }: { operatorToken?: string }) {
  const [lang, setLang] = useLang("hi");
  const hi = lang === "hi";
  const tr = (en: string, hiText: string) => (hi ? hiText : en);
  const [alerts, setAlerts] = useState<Alerts | null>(null);
  const [shift, setShift] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [connectionLost, setConnectionLost] = useState(false);
  const [audioStatus, setAudioStatus] = useState("");
  const [time, setTime] = useState(0);
  const [serverOffset, setServerOffset] = useState(0);
  const [lookup, setLookup] = useState<Hold | null>(null);
  const [issuedToken, setIssuedToken] = useState<string | null>(null);
  const [confirmRelease, setConfirmRelease] = useState<string | null>(null);
  const [releaseCodes, setReleaseCodes] = useState<number[]>([]);
  const [muted, setMuted] = useState(false);
  const audio = useRef<AudioContext | null>(null);
  const refreshing = useRef(false);
  const pending = alerts?.pending.filter((request) => Date.parse(request.deadline_at) > time + serverOffset) ?? [];
  const hasPending = !connectionLost && pending.length > 0;
  const trackExpiry = Boolean(alerts?.pending.length);
  const acceptingSearches = Boolean(alerts?.accepting_searches);

  const refresh = useCallback(async () => {
    if (refreshing.current) return;
    refreshing.current = true;
    try {
      const updated = await call<Alerts>("alerts");
      const received = Date.now();
      setServerOffset(Date.parse(updated.server_time) - received);
      setTime(received);
      setAlerts(updated);
      setConnectionLost(false);
    } catch (error) {
      if (error instanceof StoreError && error.code === "store_auth_required") {
        setAlerts(null);
        setShift(false);
        setLookup(null);
      } else setConnectionLost(true);
    } finally {
      refreshing.current = false;
    }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);
  useEffect(() => {
    if (!trackExpiry) return;
    const timer = window.setInterval(() => setTime(Date.now()), 250);
    return () => window.clearInterval(timer);
  }, [trackExpiry]);
  useEffect(() => {
    if (!shift && !acceptingSearches) return;
    void refresh();
    const timer = window.setInterval(() => void refresh(), 3000);
    const refreshOnReturn = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    document.addEventListener("visibilitychange", refreshOnReturn);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refreshOnReturn);
    };
  }, [refresh, shift, acceptingSearches]);
  useEffect(() => {
    if ((!shift && !acceptingSearches) || !hasPending || muted) return;
    function ring() {
      if (!audio.current) return;
      if (audio.current.state === "suspended") {
        void audio.current.resume().then(() => {
          if (audio.current) playStoreAlert(audio.current);
        });
      } else {
        playStoreAlert(audio.current);
      }
    }
    ring();
    const timer = window.setInterval(ring, 3000);
    return () => window.clearInterval(timer);
  }, [shift, acceptingSearches, hasPending, muted]);
  useEffect(() => {
    if (!muted) return;
    const timer = window.setTimeout(() => setMuted(false), 60000);
    return () => window.clearTimeout(timer);
  }, [muted]);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setNotice("");
    try { await action(); } catch (error) { setNotice(message(error)); }
    finally { setBusy(false); }
  }

  function submitLogin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const input = { operator_token: operatorToken, store_uid: form.get("store_uid") };
    const pin = form.get("pin");
    const setup = (event.nativeEvent as SubmitEvent).submitter?.getAttribute("value") === "setup";
    void run(async () => {
      if (setup) await call("pin", { ...input, new_pin: pin });
      await call("login", { ...input, pin });
      if (operatorToken) window.history.replaceState(null, "", "/store");
      await refresh();
    });
  }

  async function enableSound(test: boolean) {
    try {
      audio.current ??= new AudioContext();
      const context = audio.current;
      if (context.state !== "running") await context.resume();
      if (context.state !== "running") throw new Error("Audio is suspended");
      if (test) playStoreAlert(context);
      setAudioStatus(test ? "Test alert played." : "Alert sound enabled.");
    } catch {
      setAudioStatus("Sound is unavailable. Check your browser and media volume, then try Test sound.");
    }
  }

  function holdCard(hold: Hold) {
    const active = !hold.status || hold.status === "active";
    return (
      <article className="card hold-card" key={hold.token}>
        <div className="hold-head">
          <strong className="token">{hold.token}</strong>
          <span className={`chip ${active ? "live" : "off"}`}>{active ? `until ${clock(hold.expires_at)} · तक` : hold.status}</span>
        </div>
        <Items items={hold.items} />
        {hold.prescription_required && <RxNote>Check the original prescription before collection. · पर्चा ज़रूर देखें।</RxNote>}
        {active && <div className="actions">
          <button className="yes" disabled={busy} onClick={() => void run(async () => {
            await call(`holds/${hold.token}/collect`, {});
            setLookup(null);
            setIssuedToken(null);
            setNotice(`${hold.token} marked collected. दवा दे दी गई है।`);
            await refresh();
          })}><PackageCheck size={20} aria-hidden="true" />Mark collected · दवा दे दी</button>
          <button className="secondary danger" disabled={busy} onClick={() => {
            setConfirmRelease(hold.token);
            setReleaseCodes(hold.items.map((item) => item.drug_code));
          }}>
            Can’t fulfil hold · दवा नहीं दे सकते
          </button>
        </div>}
        {active && confirmRelease === hold.token && <div className="confirm-release">
          <p>Release medicines from {hold.token}? {hold.prescription_search
            ? "The patient will see which medicines you release."
            : "The patient can search again for these items."}</p>
          {hold.prescription_search && <fieldset>
            <legend>Items to release</legend>
            {hold.items.map((item) => <label className="check" key={item.drug_code}>
              <input type="checkbox" checked={releaseCodes.includes(item.drug_code)} onChange={(event) => setReleaseCodes(
                event.target.checked ? [...releaseCodes, item.drug_code] : releaseCodes.filter((code) => code !== item.drug_code)
              )} />{item.generic_name}
            </label>)}
          </fieldset>}
          <div className="actions">
            <button className="danger-button" disabled={busy || (hold.prescription_search && !releaseCodes.length)} onClick={() => void run(async () => {
              await call(`holds/${hold.token}/unfulfilled`, hold.prescription_search ? { drug_codes: releaseCodes } : {});
              setLookup(null);
              setIssuedToken(null);
              setConfirmRelease(null);
              setNotice(`Released selected medicines from ${hold.token}. चुनी हुई दवाएँ हटा दी गईं।`);
              await refresh();
            })}>Confirm · पुष्टि करें</button>
            <button className="secondary" disabled={busy} onClick={() => setConfirmRelease(null)}>Keep hold · रहने दें</button>
          </div>
        </div>}
      </article>
    );
  }

  return (
    <main>
      <header className="topbar">
        <div className="brandline">
          <Logo size={40} />
          <div>
            <span className="kicker">{hi ? "दवा-कवच" : "DavaKavach"}</span>
            <h1>{tr("Store counter", "दुकान काउंटर")}</h1>
            {alerts && <p className="storename">{alerts.name} · {alerts.store_uid}</p>}
          </div>
        </div>
        <div className="topbar-actions">
          <span className="chip demo">{tr("Demo store · simulated data", "डेमो दुकान · नमूना डेटा")}</span>
          {alerts && <span className={`chip ${acceptingSearches ? "live" : "off"}`}>
            {acceptingSearches ? tr("On shift", "शिफ्ट चालू") : tr("Off shift", "शिफ्ट बंद")}
          </span>}
          <div className="seg" role="group" aria-label="भाषा / Language">
            <button type="button" aria-pressed={hi} onClick={() => setLang("hi")}>हिंदी</button>
            <button type="button" aria-pressed={!hi} onClick={() => setLang("en")}>EN</button>
          </div>
          {alerts && <button className="secondary small" disabled={busy} onClick={() => void run(async () => {
            setShift(false);
            await call("shift", { accepting: false });
            await disableStorePush().catch(() => undefined);
            await call("logout", {});
            window.location.replace("/store");
          })}><LogOut size={18} aria-hidden="true" />{tr("Sign out", "लॉग आउट")}</button>}
        </div>
      </header>
      {notice && <p className="notice" role="status">{notice}</p>}
      {connectionLost && <p className="notice" role="status">
        Unable to refresh store requests. {shift ? "Retrying…" : "Start shift to retry."}
      </p>}
      {!alerts && (operatorToken ? (
        <form className="card login" onSubmit={submitLogin}>
          <h2>{tr("Sign in to your store", "दुकान में लॉग इन करें")}</h2>
          <label>Store ID · दुकान ID<input name="store_uid" autoComplete="username" required maxLength={32} /></label>
          <label>4-digit PIN · 4 अंकों का PIN<input name="pin" type="password" inputMode="numeric" pattern="[0-9]{4}"
            autoComplete="current-password" required /></label>
          <div className="actions">
            <button className="big" disabled={busy}>Sign in · लॉग इन</button>
            <button className="secondary" value="setup" disabled={busy}>Set first-time PIN</button>
          </div>
        </form>
      ) : <p className="empty">{tr("Open your private store link to sign in.", "लॉग इन के लिए अपनी दुकान का निजी लिंक खोलें।")}</p>)}
      {alerts && <>
        {alerts.is_demo && <p className="notice info">{tr("This is a simulated store for the demo.", "यह डेमो के लिए नमूना दुकान है।")}</p>}
        <div className="toolbar">
          <button className={acceptingSearches ? "secondary danger" : "yes"} disabled={busy} onClick={() => {
            if (!acceptingSearches) void enableSound(false);
            void run(async () => {
              await call("shift", { accepting: !acceptingSearches });
              setShift(!acceptingSearches);
              await refresh();
            });
          }}>{acceptingSearches ? tr("End shift", "शिफ्ट बंद करें") : tr("Start shift", "शिफ्ट शुरू करें")}</button>
          <button className="secondary" onClick={() => void enableSound(true)}><Volume2 size={18} aria-hidden="true" />{tr("Test sound", "आवाज़ जाँचें")}</button>
          {shift && <button className="secondary" aria-pressed={muted} onClick={() => setMuted(!muted)}><VolumeX size={18} aria-hidden="true" />
            {muted ? tr("Unmute", "आवाज़ चालू करें") : tr("Mute for 1 minute", "1 मिनट शांत करें")}
          </button>}
          <PushToggle />
        </div>
        {audioStatus && <p className="hint" role="status">{audioStatus}</p>}
        {shift && <p className="hint">{tr("Keep this screen open for sound alerts.", "आवाज़ अलर्ट के लिए यह स्क्रीन खुली रखें।")}</p>}
        <div className="columns">
          <section>
            <h2><Inbox size={22} aria-hidden="true" />{tr("Incoming requests", "नए अनुरोध")}{pending.length > 0 && <span className="count">{pending.length}</span>}</h2>
            {!pending.length && <p className="empty">{tr("No pending requests.", "अभी कोई अनुरोध नहीं है।")}</p>}
            {pending.map((request) => {
              const Card = request.offer_id ? AvailabilityCard : RequestCard;
              return <Card key={request.offer_id || request.request_id} request={request}
                seconds={Math.ceil((Date.parse(request.deadline_at) - time - serverOffset) / 1000)}
                busy={busy || connectionLost} send={(answer) => void run(async () => {
                try {
                  const reply = await call<{ token?: string; offered_codes?: number[] }>(request.offer_id ? "availability" : "reply",
                    { request_id: request.request_id, ...answer });
                  if (reply.token) setIssuedToken(reply.token);
                  else if (reply.offered_codes?.length) setNotice("Availability sent. Check the pickup column for a confirmed hold.");
                  else setNotice("Response recorded. जवाब दर्ज हुआ।");
                } finally { await refresh(); }
              })} />;
            })}
            {alerts.provisional_offers.map((offer) => <article className="card" key={offer.offer_id}>
              <p><span className="chip demo">Awaiting confirmation · पुष्टि की प्रतीक्षा</span></p>
              <p>Keep these packs available until the hold is confirmed or the offer closes at {clock(offer.expires_at)}.</p>
              <Items items={offer.items} />
            </article>)}
          </section>
          <section>
            <h2><Ticket size={22} aria-hidden="true" />{tr("Pickup", "टोकन जाँचें")}</h2>
            {issuedToken && <p className="issued" role="status">{tr("Hold created", "दवा रखी गई")} <strong>{issuedToken}</strong></p>}
            <form className="lookup" onSubmit={(event) => {
              event.preventDefault();
              const token = String(new FormData(event.currentTarget).get("token")).trim().toUpperCase();
              setLookup(null);
              void run(async () => setLookup(await call<Hold>("holds/" + encodeURIComponent(token))));
            }}>
              <label>{tr("Pickup token", "पिकअप टोकन")}<input name="token" placeholder="DK-XXXX" maxLength={7} required autoCapitalize="characters" autoComplete="off" /></label>
              <button disabled={busy}>{tr("Find", "खोजें")}</button>
            </form>
            {lookup && holdCard(lookup)}
            <h3>{tr("Active holds", "रखी हुई दवाएँ")} ({alerts.active_holds.length})</h3>
            {!alerts.active_holds.length && <p className="empty">{tr("No active holds.", "अभी कोई दवा रखी नहीं है।")}</p>}
            {alerts.active_holds.filter((hold) => hold.token !== lookup?.token).map(holdCard)}
          </section>
        </div>
      </>}
    </main>
  );
}
