"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { playStoreAlert } from "./alert-sound";
import PushToggle, { disableStorePush } from "./push-toggle";

type Item = { salt_key: string; generic_name: string; qty_packs: number };
type Pending = { request_id: string; deadline_at: string; items: Item[]; prescription_required: boolean };
type Hold = { token: string; expires_at: string; items: Item[]; status?: string; prescription_required?: boolean };
type Alerts = {
  store_uid: string; name: string; is_demo: boolean; pending: Pending[]; active_holds: Hold[]; server_time: string;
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
  return <ul>{items.map((item, index) => (
    <li key={index}>{item.generic_name} · {item.qty_packs} pack(s)</li>
  ))}</ul>;
}

function RequestCard({ request, send, busy, seconds }: {
  request: Pending; send: (answer: object) => void; busy: boolean; seconds: number;
}) {
  const [missing, setMissing] = useState<string[]>([]);
  return (
    <article className="card">
      <p><strong>{seconds}s left to reply · जवाब देने का समय</strong></p>
      <Items items={request.items} />
      {request.prescription_required && <p>Check the original prescription at pickup.</p>}
      {request.items.length > 1 && (
        <fieldset>
          <legend>Unavailable items</legend>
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
        <button disabled={busy} onClick={() => send({ answer: "yes" })}>Hold all items · हाँ</button>
        <button className="secondary" disabled={busy || (request.items.length > 1 && !missing.length)}
          onClick={() => send({ answer: "not_in_stock", ...(missing.length ? { missing_salt_keys: missing } : {}) })}>
          Out of stock · नहीं है
        </button>
      </div>
    </article>
  );
}

export default function StoreCounter({ operatorToken }: { operatorToken?: string }) {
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
  const [muted, setMuted] = useState(false);
  const audio = useRef<AudioContext | null>(null);
  const refreshing = useRef(false);
  const pending = alerts?.pending.filter((request) => Date.parse(request.deadline_at) > time + serverOffset) ?? [];
  const hasPending = !connectionLost && pending.length > 0;
  const trackExpiry = Boolean(alerts?.pending.length);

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
    if (!shift) return;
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
  }, [refresh, shift]);
  useEffect(() => {
    if (!shift || !hasPending || muted) return;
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
  }, [shift, hasPending, muted]);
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
        <strong className="token">{hold.token}</strong> · {active ? `until ${clock(hold.expires_at)}` : hold.status}
        <Items items={hold.items} />
        {hold.prescription_required && <p>Check the original prescription before collection.</p>}
        {active && <div className="actions">
          <button disabled={busy} onClick={() => void run(async () => {
            await call(`holds/${hold.token}/collect`, {});
            setLookup(null);
            setIssuedToken(null);
            setNotice(`${hold.token} marked collected. दवा दे दी गई है।`);
            await refresh();
          })}>Mark collected · दवा दे दी</button>
          <button className="secondary danger" disabled={busy} onClick={() => setConfirmRelease(hold.token)}>
            Can’t fulfil hold · दवा नहीं दे सकते
          </button>
        </div>}
        {active && confirmRelease === hold.token && <div className="confirm-release">
          <p>Invalidate {hold.token}? The patient will need another store.</p>
          <div className="actions">
            <button className="danger-button" disabled={busy} onClick={() => void run(async () => {
              await call(`holds/${hold.token}/unfulfilled`, {});
              setLookup(null);
              setIssuedToken(null);
              setConfirmRelease(null);
              setNotice(`${hold.token} invalidated. टोकन रद्द हो गया।`);
              await refresh();
            })}>Confirm · पुष्टि करें</button>
            <button className="secondary" disabled={busy} onClick={() => setConfirmRelease(null)}>Keep hold</button>
          </div>
        </div>}
      </article>
    );
  }

  return (
    <main>
      <header>
        <div>
          <span className="brand">DavaKavach</span>
          <h1>Store counter</h1>
          {alerts && <p>{alerts.name} · {alerts.store_uid}</p>}
        </div>
        {alerts && <button className="secondary" disabled={busy} onClick={() => void run(async () => {
          setShift(false);
          await disableStorePush().catch(() => undefined);
          await call("logout", {});
          window.location.replace("/store");
        })}>Sign out</button>}
      </header>
      {notice && <p className="notice" role="status">{notice}</p>}
      {connectionLost && <p className="notice" role="status">
        Unable to refresh store requests. {shift ? "Retrying…" : "Start shift to retry."}
      </p>}
      {!alerts && (operatorToken ? (
        <form className="card login" onSubmit={submitLogin}>
          <label>Store ID<input name="store_uid" autoComplete="username" required maxLength={32} /></label>
          <label>4-digit PIN<input name="pin" type="password" inputMode="numeric" pattern="[0-9]{4}"
            autoComplete="current-password" required /></label>
          <div className="actions">
            <button disabled={busy}>Sign in</button>
            <button className="secondary" value="setup" disabled={busy}>Set first-time PIN</button>
          </div>
        </form>
      ) : <p>Open your private store link to sign in.</p>)}
      {alerts && <>
        {alerts.is_demo && <p className="notice">Simulated store</p>}
        <div className="actions toolbar">
          <button onClick={() => {
            if (!shift) void enableSound(false);
            setShift(!shift);
          }}>{shift ? "End shift · शिफ्ट बंद करें" : "Start shift · शिफ्ट शुरू करें"}</button>
          <button className="secondary" onClick={() => void enableSound(true)}>Test sound · आवाज़ जाँचें</button>
          {shift && <button className="secondary" onClick={() => setMuted(!muted)}>
            {muted ? "Unmute" : "Mute for 1 minute"}
          </button>}
          <PushToggle />
        </div>
        {audioStatus && <p role="status">{audioStatus}</p>}
        {shift && <p>Keep this screen open for sound alerts.</p>}
        <div className="columns">
          <section>
            <h2>Incoming requests · नए अनुरोध</h2>
            {!pending.length && <p>No pending requests.</p>}
            {pending.map((request) => <RequestCard key={request.request_id} request={request}
              seconds={Math.ceil((Date.parse(request.deadline_at) - time - serverOffset) / 1000)}
              busy={busy || connectionLost} send={(answer) => void run(async () => {
                try {
                  const reply = await call<{ token?: string }>("reply", { request_id: request.request_id, ...answer });
                  if (reply.token) setIssuedToken(reply.token);
                  else setNotice("Response recorded. जवाब दर्ज हुआ।");
                } finally { await refresh(); }
              })} />)}
          </section>
          <section>
            <h2>Pickup · टोकन जाँचें</h2>
            {issuedToken && <p className="issued" role="status">Hold created · होल्ड बना <strong>{issuedToken}</strong></p>}
            <form className="lookup" onSubmit={(event) => {
              event.preventDefault();
              const token = String(new FormData(event.currentTarget).get("token")).trim().toUpperCase();
              setLookup(null);
              void run(async () => setLookup(await call<Hold>("holds/" + encodeURIComponent(token))));
            }}>
              <label>Pickup token<input name="token" placeholder="DK-XXXX" maxLength={7} required /></label>
              <button className="secondary" disabled={busy}>Find</button>
            </form>
            {lookup && holdCard(lookup)}
            <h3>Active holds ({alerts.active_holds.length})</h3>
            {!alerts.active_holds.length && <p>No active holds.</p>}
            {alerts.active_holds.filter((hold) => hold.token !== lookup?.token).map(holdCard)}
          </section>
        </div>
      </>}
    </main>
  );
}
