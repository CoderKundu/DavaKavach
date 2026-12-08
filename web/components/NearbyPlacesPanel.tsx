"use client";

import { useEffect, useMemo, useState } from "react";
import type { PatientHoldRequestView } from "@/lib/holds/patient";
import type { LineResult } from "@/lib/levels";
import type { NearbyResult } from "@/lib/places";
import RequestProgressChecklist, {
  type ProgressStepItem,
} from "./RequestProgressChecklist";

type Lang = "hi" | "en";

const ACTIVE_HOLD_STORAGE_KEY = "dk_active_hold_request_id";

function getOrCreateDeviceId(): string {
  if (typeof window === "undefined") return "ssr";
  const key = "dk_device_id";
  let id = window.localStorage.getItem(key);
  if (!id) {
    id = "dev_" + Math.random().toString(36).slice(2) + Date.now().toString(36);
    window.localStorage.setItem(key, id);
  }
  return id;
}

export default function NearbyPlacesPanel({
  lines,
  lang,
}: {
  lines: LineResult[];
  lang: Lang;
}) {
  const [pincode, setPincode] = useState("");
  const [lastOrigin, setLastOrigin] = useState<{
    lat: number;
    lon: number;
    accuracy_m?: number;
  } | null>(null);
  const [lastPincode, setLastPincode] = useState<string | null>(null);

  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [nearby, setNearby] = useState<NearbyResult | null>(null);
  const [activeTab, setActiveTab] = useState<"ja_kendra" | "govt">("ja_kendra");

  // Hold basket + live Uber-style 20s 4-store cascade state
  const [selectedSalts, setSelectedSalts] = useState<Record<string, boolean>>({});
  const [holdBusy, setHoldBusy] = useState(false);
  const [holdError, setHoldError] = useState<string | null>(null);
  const [holdReq, setHoldReq] = useState<PatientHoldRequestView | null>(null);
  const [triedPlaceIds, setTriedPlaceIds] = useState<number[]>([]);

  const eligibleLines = useMemo(
    () =>
      lines.filter(
        (l) =>
          l.status === "matched" &&
          !l.flags.locked &&
          l.medicine &&
          (l.levels?.L1_free_govt || l.levels?.L2_jan_aushadhi)
      ),
    [lines]
  );

  const holdableLines = useMemo(() => {
    const seen = new Set<string>();
    const out: LineResult[] = [];
    for (const l of eligibleLines) {
      if (
        l.levels?.L2_jan_aushadhi &&
        l.levels.L2_jan_aushadhi.hold_allowed &&
        l.medicine
      ) {
        const sk = l.medicine.salt_key;
        if (!seen.has(sk)) {
          seen.add(sk);
          out.push(l);
        }
      }
    }
    return out;
  }, [eligibleLines]);

  const saltSignature = useMemo(
    () =>
      eligibleLines
        .map((l) => l.medicine!.salt_key)
        .sort()
        .join("|"),
    [eligibleLines]
  );

  // Reset stale nearby results & rebuild selectedSalts when medicine list changes
  useEffect(() => {
    setNearby(null);
    const next: Record<string, boolean> = {};
    for (const l of holdableLines) {
      next[l.medicine!.salt_key] = true;
    }
    setSelectedSalts(next);
  }, [saltSignature, holdableLines]);

  // Restore any active hold request after page reload
  useEffect(() => {
    if (typeof window === "undefined") return;
    const savedId = window.localStorage.getItem(ACTIVE_HOLD_STORAGE_KEY);
    if (!savedId || holdReq) return;
    const devId = getOrCreateDeviceId();
    fetch(
      `/api/holds/requests/${encodeURIComponent(savedId)}?device_id=${encodeURIComponent(devId)}`
    )
      .then((r) => (r.ok ? r.json() : null))
      .then((data: PatientHoldRequestView | null) => {
        if (!data) {
          window.localStorage.removeItem(ACTIVE_HOLD_STORAGE_KEY);
          return;
        }
        if (
          data.status === "waiting" ||
          (data.status === "held" && data.hold?.status === "active")
        ) {
          setHoldReq(data);
        } else {
          window.localStorage.removeItem(ACTIVE_HOLD_STORAGE_KEY);
        }
      })
      .catch(() => {
        // ignore
      });
  }, [holdReq]);

  // Poll every 2 seconds while waiting (or every 8s while held to detect collect/unfulfilled)
  useEffect(() => {
    if (!holdReq) return;
    const isWaiting = holdReq.status === "waiting";
    const isActiveHold =
      holdReq.status === "held" && holdReq.hold?.status === "active";
    if (!isWaiting && !isActiveHold) return;

    const intervalMs = isWaiting ? 2000 : 8000;
    const devId = getOrCreateDeviceId();

    const timer = setInterval(async () => {
      try {
        const res = await fetch(
          `/api/holds/requests/${encodeURIComponent(holdReq.request_id)}?device_id=${encodeURIComponent(devId)}`
        );
        if (!res.ok) return;
        const next = (await res.json()) as PatientHoldRequestView;
        setHoldReq(next);
        if (
          next.status === "cancelled" ||
          next.status === "no_answer" ||
          next.status === "not_in_stock" ||
          (next.hold && next.hold.status !== "active")
        ) {
          window.localStorage.removeItem(ACTIVE_HOLD_STORAGE_KEY);
        }
      } catch {
        // retry on next tick
      }
    }, intervalMs);

    return () => clearInterval(timer);
  }, [holdReq]);

  if (eligibleLines.length === 0) return null;

  const saltKeys = Array.from(
    new Set(eligibleLines.map((l) => l.medicine!.salt_key))
  );
  const hasL1 = eligibleLines.some((l) => Boolean(l.levels?.L1_free_govt));
  const hasL2 = eligibleLines.some((l) => Boolean(l.levels?.L2_jan_aushadhi));

  const labelBySalt = new Map<string, string>();
  for (const l of eligibleLines) {
    if (l.medicine) {
      labelBySalt.set(
        l.medicine.salt_key,
        lang === "hi" ? l.medicine.display_hi : l.medicine.display_en
      );
    }
  }

  const fetchNearby = async (payload: {
    origin?: { lat: number; lon: number; accuracy_m?: number } | null;
    pincode?: string | null;
  }) => {
    setLoading(true);
    setErrorMsg(null);
    setLastOrigin(payload.origin ?? null);
    setLastPincode(payload.pincode ?? null);
    try {
      const need: Array<"govt" | "ja_kendra"> = [];
      if (hasL2) need.push("ja_kendra");
      if (hasL1) need.push("govt");
      if (need.length === 0) need.push("ja_kendra", "govt");

      const res = await fetch("/api/nearby", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          origin: payload.origin ?? null,
          pincode: payload.pincode ?? null,
          salt_keys: saltKeys,
          need,
          radius_km: 10,
          limit: 6,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(
          lang === "hi"
            ? data?.error?.message_hi || "पास के केंद्र नहीं मिल सके।"
            : data?.error?.message_en || "Could not find nearby centres."
        );
        return;
      }
      const typed = data as NearbyResult;
      setNearby(typed);
      if (typed.ja_kendra.length === 0 && typed.govt.length > 0) {
        setActiveTab("govt");
      } else {
        setActiveTab("ja_kendra");
      }
    } catch {
      setErrorMsg(
        lang === "hi"
          ? "नेटवर्क समस्या। कृपया दोबारा प्रयास करें।"
          : "Network error. Please try again."
      );
    } finally {
      setLoading(false);
    }
  };

  const handleUseGps = () => {
    if (typeof window === "undefined" || !("geolocation" in navigator)) {
      void fetchNearby({ origin: null, pincode: null });
      return;
    }
    setLoading(true);
    setErrorMsg(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        void fetchNearby({
          origin: {
            lat: pos.coords.latitude,
            lon: pos.coords.longitude,
            accuracy_m: pos.coords.accuracy,
          },
        });
      },
      () => {
        void fetchNearby({ origin: null, pincode: null });
      },
      { enableHighAccuracy: false, timeout: 6000, maximumAge: 60000 }
    );
  };

  const handlePincodeSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = pincode.replace(/\D/g, "");
    if (clean.length !== 6) {
      setErrorMsg(
        lang === "hi"
          ? "कृपया 6 अंकों का पिनकोड लिखें (जैसे 226002)।"
          : "Please enter a valid 6-digit UP pincode (e.g. 226002)."
      );
      return;
    }
    void fetchNearby({ pincode: clean });
  };

  const startHoldCascade = async (excludeExtra: number[] = []) => {
    const items = holdableLines
      .filter((l) => selectedSalts[l.medicine!.salt_key] !== false)
      .slice(0, 5)
      .map((l) => ({
        salt_key: l.medicine!.salt_key,
        drug_code: l.levels!.L2_jan_aushadhi!.drug_code,
        qty_packs: 1,
      }));

    if (items.length === 0) {
      setHoldError(
        lang === "hi"
          ? "कृपया होल्ड करने के लिए कम से कम 1 दवा चुनें।"
          : "Please select at least 1 medicine to hold."
      );
      return;
    }

    setHoldBusy(true);
    setHoldError(null);
    try {
      const exclude = Array.from(new Set([...triedPlaceIds, ...excludeExtra]));
      const res = await fetch("/api/holds/requests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          device_id: getOrCreateDeviceId(),
          items,
          origin: lastOrigin,
          pincode: lastPincode,
          exclude_place_ids: exclude,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setHoldError(
          lang === "hi"
            ? data?.error?.message_hi || "होल्ड अनुरोध शुरू नहीं हो सका।"
            : data?.error?.message_en || "Could not start hold request."
        );
        return;
      }
      const created = data as PatientHoldRequestView;
      setHoldReq(created);
      setTriedPlaceIds((prev) =>
        Array.from(new Set([...prev, ...created.targets.map((t) => t.place_id)]))
      );
      if (typeof window !== "undefined") {
        window.localStorage.setItem(ACTIVE_HOLD_STORAGE_KEY, created.request_id);
      }
    } catch {
      setHoldError(
        lang === "hi"
          ? "नेटवर्क समस्या। कृपया दोबारा प्रयास करें।"
          : "Network error. Please try again."
      );
    } finally {
      setHoldBusy(false);
    }
  };

  const handleCancelHold = async () => {
    if (!holdReq) return;
    setHoldBusy(true);
    try {
      await fetch(
        `/api/holds/requests/${encodeURIComponent(holdReq.request_id)}/cancel`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ device_id: getOrCreateDeviceId() }),
        }
      );
      setHoldReq(null);
      if (typeof window !== "undefined") {
        window.localStorage.removeItem(ACTIVE_HOLD_STORAGE_KEY);
      }
    } finally {
      setHoldBusy(false);
    }
  };

  const speakHindi = (text: string) => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = "hi-IN";
    u.rate = 0.95;
    window.speechSynthesis.speak(u);
  };

  return (
    <div
      id="nearby-stores-section"
      className="rounded-2xl bg-emerald-50/60 border border-emerald-200 p-4 space-y-3 scroll-mt-16"
    >
      <div>
        <h3 className="text-sm font-bold text-emerald-950">
          📍{" "}
          {lang === "hi"
            ? "पास के जन औषधि केंद्र और सरकारी अस्पताल"
            : "Nearby Jan Aushadhi Kendras & Govt Hospitals"}
        </h3>
        <p className="text-[11px] text-emerald-900/80 mt-0.5">
          {lang === "hi"
            ? "असली दूरी, गूगल मैप्स रास्ता और 20-सेकंड लाइव स्टॉक होल्ड"
            : "Real distance cards, Google Maps directions & live 20s stock hold"}
        </p>
      </div>

      {/* Location controls: GPS + Pincode */}
      <div className="space-y-2">
        <button
          type="button"
          onClick={handleUseGps}
          disabled={loading}
          className="w-full rounded-xl bg-teal-700 text-white py-2.5 px-3 text-xs font-semibold shadow-2xs active:scale-[0.99] disabled:opacity-60"
        >
          {loading
            ? lang === "hi"
              ? "पास के केंद्र खोजे जा रहे हैं..."
              : "Finding nearest centres..."
            : lang === "hi"
            ? "📍 मेरी लोकेशन (GPS) से खोजें"
            : "📍 Find Near My Location (GPS)"}
        </button>

        <form onSubmit={handlePincodeSubmit} className="flex gap-2">
          <input
            type="text"
            inputMode="numeric"
            maxLength={6}
            value={pincode}
            onChange={(e) => setPincode(e.target.value.replace(/\D/g, ""))}
            placeholder={
              lang === "hi"
                ? "या पिनकोड लिखें (226002)"
                : "Or enter UP pincode (226002)"
            }
            className="flex-1 rounded-xl bg-white border border-emerald-200 px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-teal-600"
          />
          <button
            type="submit"
            disabled={loading}
            className="rounded-xl bg-white border border-emerald-300 text-emerald-900 px-3 py-2 text-xs font-semibold hover:bg-emerald-50 disabled:opacity-60 shrink-0"
          >
            {lang === "hi" ? "खोजें" : "Search"}
          </button>
        </form>
      </div>

      {errorMsg && (
        <div className="rounded-xl bg-rose-50 border border-rose-200 px-3 py-2 text-xs text-rose-800">
          {errorMsg}
        </div>
      )}

      {/* === UBER-STYLE 20s 4-STORE HOLD CASCADE & TOKEN CARD === */}
      {holdableLines.length > 0 && (
        <div className="rounded-2xl bg-white border border-teal-200 p-3.5 space-y-2.5 shadow-2xs">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-bold text-teal-950">
              🔔{" "}
              {lang === "hi"
                ? "जन औषधि लाइव स्टॉक चेक और होल्ड"
                : "Jan Aushadhi Live Stock Check & Hold"}
            </span>
            <span className="text-[10px] font-semibold bg-teal-50 text-teal-800 px-2 py-0.5 rounded-full border border-teal-200">
              20s × 4 stores
            </span>
          </div>

          {/* Active Hold Token Card */}
          {holdReq?.status === "held" && holdReq.hold && (
            <div className="rounded-2xl bg-emerald-50 border-2 border-emerald-500 p-3.5 space-y-2.5">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="text-[11px] font-bold uppercase tracking-wide text-emerald-800">
                    ✅{" "}
                    {lang === "hi"
                      ? "दवा स्टॉक में है · 2 घंटे के लिए होल्ड"
                      : "In Stock · Held for 2 Hours"}
                  </div>
                  <div className="text-2xl font-black tracking-wider text-slate-950 font-mono mt-0.5">
                    {holdReq.hold.token}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => speakHindi(holdReq.hold!.voice_hi)}
                  className="rounded-full bg-white border border-emerald-300 px-2.5 py-1 text-xs font-semibold text-emerald-900"
                >
                  🔊 {lang === "hi" ? "सुनें" : "Listen"}
                </button>
              </div>

              <div className="rounded-xl bg-white border border-emerald-200 p-2.5 text-xs space-y-1">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span className="font-bold text-slate-900">
                    {holdReq.hold.store.name}
                  </span>
                  {holdReq.hold.store.is_demo && (
                    <span className="text-[10px] font-bold bg-amber-100 text-amber-900 px-1.5 py-0.5 rounded-full">
                      Simulated
                    </span>
                  )}
                </div>
                {holdReq.hold.store.address && (
                  <p className="text-[11px] text-slate-600">
                    {holdReq.hold.store.address}
                  </p>
                )}
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <a
                    href={holdReq.hold.store.directions_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 rounded-lg bg-slate-900 text-white px-3 py-1.5 text-[11px] font-semibold"
                  >
                    🗺️ {lang === "hi" ? "स्टोर का रास्ता (Google Maps)" : "Store Directions (Google Maps)"} ↗
                  </a>
                  {holdReq.hold.store.phone && (
                    <a
                      href={`tel:${holdReq.hold.store.phone}`}
                      className="text-[11px] font-semibold text-teal-800 underline"
                    >
                      📞 {holdReq.hold.store.phone}
                    </a>
                  )}
                </div>
              </div>

              <ul className="text-[11px] text-slate-800 space-y-0.5 pl-1">
                {holdReq.hold.items.map((it) => (
                  <li key={`${it.salt_key}-${it.drug_code}`}>
                    • {it.generic_name} × {it.qty_packs}
                    {it.mrp != null ? ` (₹${it.mrp})` : ""}
                  </li>
                ))}
              </ul>

              {holdReq.hold.notes.map((n, i) => (
                <div
                  key={i}
                  className="rounded-lg bg-amber-50 border border-amber-200 px-2.5 py-1.5 text-[11px] text-amber-950 font-medium"
                >
                  📋 {lang === "hi" ? n.hi : n.en}
                </div>
              ))}

              <div className="flex items-center justify-between gap-2 text-[11px] text-emerald-900 pt-0.5">
                <span>
                  📸{" "}
                  {lang === "hi"
                    ? "इस टोकन का स्क्रीनशॉट ले लें"
                    : "Screenshot this token for counter pickup"}
                </span>
                <button
                  type="button"
                  onClick={handleCancelHold}
                  disabled={holdBusy}
                  className="text-rose-700 font-semibold hover:underline"
                >
                  {lang === "hi" ? "रद्द करें" : "Cancel"}
                </button>
              </div>
            </div>
          )}

          {/* Waiting / Live 20s Cascade Progress (Antigravity-style checklist) */}
          {holdReq?.status === "waiting" && (
            <div className="space-y-2">
              <RequestProgressChecklist
                title={
                  lang === "hi"
                    ? "लाइव जन औषधि स्टॉक ट्रैकर (20 सेकंड प्रति स्टोर)"
                    : "Live Kendra Stock Tracker (20s per store)"
                }
                steps={[
                  {
                    id: "oos",
                    label:
                      lang === "hi"
                        ? "नज़दीकी 4 जन औषधि केंद्र चुने गए"
                        : "Selected nearest 4 eligible Jan Aushadhi Kendras",
                    detail:
                      holdReq.skipped_oos_count && holdReq.skipped_oos_count > 0
                        ? lang === "hi"
                          ? `${holdReq.skipped_oos_count} आउट-ऑफ़-स्टॉक स्टोर अपने आप छोड़े गए`
                          : `Auto-skipped ${holdReq.skipped_oos_count} recently out-of-stock store(s)`
                        : undefined,
                    status: "done",
                  },
                  ...holdReq.targets.map((t): ProgressStepItem => ({
                    id: `store-${t.place_id}`,
                    label: `#${t.offer_rank} ${t.name}`,
                    detail:
                      t.status === "pinged"
                        ? lang === "hi"
                          ? `🔔 स्टोर से जवाब का इंतज़ार (${t.seconds_left ?? 0}s बाकी)`
                          : `🔔 Ringing store counter (${t.seconds_left ?? 0}s left)`
                        : t.status === "not_in_stock"
                        ? lang === "hi"
                          ? "स्टॉक नहीं — अगले स्टोर पर भेजा गया"
                          : "Out of stock — moved to next Kendra"
                        : t.status === "timeout"
                        ? lang === "hi"
                          ? "20 सेकंड में जवाब नहीं — अगले स्टोर पर भेजा गया"
                          : "No answer in 20s — moved to next Kendra"
                        : t.status === "yes"
                        ? lang === "hi"
                          ? "स्टॉक पक्का हुआ!"
                          : "Confirmed in stock!"
                        : lang === "hi"
                        ? "कतार में इंतज़ार"
                        : "Waiting in queue",
                    status:
                      t.status === "pinged"
                        ? "in_progress"
                        : t.status === "yes"
                        ? "done"
                        : t.status === "not_in_stock" || t.status === "timeout"
                        ? "failed"
                        : "pending",
                  })),
                  {
                    id: "token",
                    label:
                      lang === "hi"
                        ? "होल्ड टोकन (DK-XXXX) और गूगल मैप्स लिंक जारी करें"
                        : "Issue DK-XXXX Hold Token & Google Maps link",
                    status: "pending",
                  },
                ]}
              />
              <button
                type="button"
                onClick={handleCancelHold}
                disabled={holdBusy}
                className="w-full rounded-xl bg-slate-100 text-slate-700 py-2 text-xs font-semibold hover:bg-slate-200"
              >
                {lang === "hi" ? "खोज रोकें (Cancel)" : "Cancel Request"}
              </button>
            </div>
          )}

          {/* Unfulfilled / No Answer / Out of Stock Retry */}
          {holdReq &&
            (holdReq.status === "no_answer" ||
              holdReq.status === "not_in_stock" ||
              holdReq.status === "unfulfilled") && (
              <div className="rounded-xl bg-amber-50 border border-amber-200 p-3 space-y-2 text-xs text-amber-950">
                <div className="font-bold">
                  {holdReq.status === "unfulfilled"
                    ? lang === "hi"
                      ? "स्टोर ने होल्ड रद्द कर दिया (स्टॉक खत्म)।"
                      : "Store released the hold (out of stock)."
                    : lang === "hi"
                    ? "इन 4 केंद्रों से स्टॉक की पुष्टि नहीं मिल सकी।"
                    : "None of those 4 Kendras confirmed stock."}
                </div>
                <button
                  type="button"
                  onClick={() =>
                    startHoldCascade(
                      holdReq.hold ? [holdReq.hold.store.place_id] : []
                    )
                  }
                  disabled={holdBusy}
                  className="rounded-xl bg-teal-700 text-white px-3.5 py-2 text-xs font-semibold"
                >
                  🔄{" "}
                  {lang === "hi"
                    ? "अगले 4 जन औषधि केंद्रों में जाँचें"
                    : "Try Next 4 Jan Aushadhi Kendras"}
                </button>
              </div>
            )}

          {/* Basket selector when no active/waiting hold */}
          {(!holdReq ||
            holdReq.status === "cancelled" ||
            (holdReq.hold && holdReq.hold.status === "expired")) && (
            <div className="space-y-2">
              <div className="space-y-1">
                {holdableLines.map((l) => {
                  const sk = l.medicine!.salt_key;
                  const checked = selectedSalts[sk] !== false;
                  return (
                    <label
                      key={sk}
                      className="flex items-center justify-between gap-2 rounded-xl bg-slate-50 border border-slate-200 px-2.5 py-1.5 text-xs cursor-pointer"
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) =>
                            setSelectedSalts((prev) => ({
                              ...prev,
                              [sk]: e.target.checked,
                            }))
                          }
                          className="accent-teal-700"
                        />
                        <span className="font-medium text-slate-900 truncate">
                          {lang === "hi"
                            ? l.medicine!.display_hi
                            : l.medicine!.display_en}
                        </span>
                      </span>
                      <span className="shrink-0 font-bold text-teal-800">
                        ₹{l.levels!.L2_jan_aushadhi!.mrp}
                      </span>
                    </label>
                  );
                })}
              </div>

              <button
                type="button"
                onClick={() => startHoldCascade()}
                disabled={holdBusy}
                className="w-full rounded-xl bg-slate-900 text-white py-2.5 px-3 text-xs font-semibold shadow-2xs active:scale-[0.99] disabled:opacity-60"
              >
                {holdBusy
                  ? lang === "hi"
                    ? "अनुरोध भेजा जा रहा है..."
                    : "Sending hold request..."
                  : lang === "hi"
                  ? "🔔 सबसे नज़दीकी 4 केंद्रों में स्टॉक चेक करें"
                  : "🔔 Check Stock & Hold (Nearest 4 Kendras)"}
              </button>
            </div>
          )}

          {holdError && (
            <div className="rounded-xl bg-rose-50 border border-rose-200 px-3 py-2 text-xs text-rose-800">
              {holdError}
            </div>
          )}
        </div>
      )}

      {/* Nearby Distance Cards (GPS / Pincode results) */}
      {nearby && (
        <div className="space-y-2.5 pt-1">
          <div className="flex items-center justify-between text-[11px] text-emerald-900/80">
            <span>
              {nearby.origin_label} · ≤ {nearby.radius_used_km} km
            </span>
            <span className="font-mono text-[10px]">{nearby.db_ms}ms</span>
          </div>

          <div className="grid grid-cols-2 gap-1.5 rounded-xl bg-white p-1 border border-emerald-200 text-xs font-semibold">
            <button
              type="button"
              onClick={() => setActiveTab("ja_kendra")}
              className={`rounded-lg py-1.5 px-2 ${
                activeTab === "ja_kendra"
                  ? "bg-teal-700 text-white"
                  : "text-slate-700"
              }`}
            >
              🏪{" "}
              {lang === "hi"
                ? `जन औषधि (${Math.min(nearby.ja_kendra.length, 4)})`
                : `Jan Aushadhi (${Math.min(nearby.ja_kendra.length, 4)})`}
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("govt")}
              className={`rounded-lg py-1.5 px-2 ${
                activeTab === "govt"
                  ? "bg-teal-700 text-white"
                  : "text-slate-700"
              }`}
            >
              🏥{" "}
              {lang === "hi"
                ? `सरकारी अस्पताल (${Math.min(nearby.govt.length, 4)})`
                : `Govt Free (${Math.min(nearby.govt.length, 4)})`}
            </button>
          </div>

          {activeTab === "ja_kendra" && (
            <div className="space-y-2">
              {nearby.ja_kendra.length === 0 ? (
                <p className="text-xs text-slate-600 bg-white rounded-xl p-3 border border-slate-200">
                  {lang === "hi"
                    ? "इस क्षेत्र में जन औषधि केंद्र नहीं मिला। दूसरा पिनकोड आज़माएँ।"
                    : "No Jan Aushadhi Kendra found within range. Try another pincode."}
                </p>
              ) : (
                nearby.ja_kendra.slice(0, 4).map((k, idx) => (
                  <div
                    key={k.place_id}
                    className="rounded-xl bg-white border border-slate-200 p-3 space-y-1.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="text-[10px] font-bold bg-teal-100 text-teal-900 px-1.5 py-0.5 rounded-full">
                            #{idx + 1}
                          </span>
                          {k.is_demo && (
                            <span className="text-[10px] font-bold bg-amber-100 text-amber-900 px-1.5 py-0.5 rounded-full">
                              Simulated
                            </span>
                          )}
                          {k.code && (
                            <span className="text-[10px] font-mono text-slate-500">
                              {k.code}
                            </span>
                          )}
                        </div>
                        <div className="text-xs font-bold text-slate-900 mt-0.5">
                          {k.name}
                        </div>
                      </div>
                      <span className="shrink-0 text-xs font-bold text-teal-800 bg-teal-50 px-2 py-0.5 rounded-lg border border-teal-200">
                        {k.distance_approx ? "~" : ""}
                        {k.distance_km.toFixed(1)} km
                      </span>
                    </div>

                    {k.address && (
                      <p className="text-[11px] text-slate-600 leading-snug">
                        {k.address}
                      </p>
                    )}

                    <div className="flex items-center justify-between gap-2 pt-1">
                      <a
                        href={k.directions_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 rounded-lg bg-slate-900 text-white px-3 py-1.5 text-[11px] font-semibold hover:bg-slate-800"
                      >
                        🗺️ {lang === "hi" ? "गूगल मैप्स रास्ता" : "Google Maps"} ↗
                      </a>
                      {k.phone && (
                        <a
                          href={`tel:${k.phone}`}
                          className="text-[11px] font-semibold text-teal-800 hover:underline"
                        >
                          📞 {k.phone}
                        </a>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          )}

          {activeTab === "govt" && (
            <div className="space-y-2">
              {nearby.govt.length === 0 ? (
                <p className="text-xs text-slate-600 bg-white rounded-xl p-3 border border-slate-200">
                  {lang === "hi"
                    ? "इन दवाओं के लिए पास का सरकारी अस्पताल सूचीबद्ध नहीं है।"
                    : "No matching free govt facility found for these medicines within range."}
                </p>
              ) : (
                nearby.govt.slice(0, 4).map((g) => (
                  <div
                    key={g.place_id}
                    className="rounded-xl bg-white border border-slate-200 p-3 space-y-1.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <span className="text-[10px] font-bold bg-emerald-100 text-emerald-900 px-1.5 py-0.5 rounded-full">
                          {g.facility_level}
                        </span>
                        <div className="text-xs font-bold text-slate-900 mt-0.5">
                          {g.name}
                        </div>
                      </div>
                      <span className="shrink-0 text-xs font-bold text-emerald-800 bg-emerald-50 px-2 py-0.5 rounded-lg border border-emerald-200">
                        {g.distance_approx ? "~" : ""}
                        {g.distance_km.toFixed(1)} km
                      </span>
                    </div>

                    {g.free_for.length > 0 && (
                      <div className="flex flex-wrap gap-1">
                        {g.free_for.map((sk) => {
                          const isExact = g.free_kind[sk] === "exact";
                          return (
                            <span
                              key={sk}
                              className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${
                                isExact
                                  ? "bg-emerald-50 text-emerald-900 border-emerald-200"
                                  : "bg-amber-50 text-amber-900 border-amber-200"
                              }`}
                            >
                              {isExact ? "₹0 " : "~ "}
                              {labelBySalt.get(sk) || sk}
                            </span>
                          );
                        })}
                      </div>
                    )}

                    <div className="flex items-center justify-between gap-2 pt-1">
                      <a
                        href={g.directions_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 rounded-lg bg-slate-900 text-white px-3 py-1.5 text-[11px] font-semibold hover:bg-slate-800"
                      >
                        🗺️ {lang === "hi" ? "गूगल मैप्स रास्ता" : "Google Maps"} ↗
                      </a>
                      <span className="text-[10px] text-slate-500">
                        {lang === "hi"
                          ? "पर्ची लेकर सीधे जाएँ"
                          : "Walk in with prescription"}
                      </span>
                    </div>
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
