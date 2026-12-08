"use client";

import { useEffect, useMemo, useState } from "react";
import type { LineResult } from "@/lib/levels";
import type { NearbyResult } from "@/lib/places";
import type { VoiceNearbyHints } from "@/lib/plan-voice";
type Lang = "hi" | "en";

export default function NearbyPlacesPanel({
  lines,
  lang,
  onNearbyChange,
}: {
  lines: LineResult[];
  lang: Lang;
  onNearbyChange?: (hints: VoiceNearbyHints) => void;
}) {
  const [pincode, setPincode] = useState("");
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [nearby, setNearby] = useState<NearbyResult | null>(null);
  const [activeTab, setActiveTab] = useState<"ja_kendra" | "govt">("ja_kendra");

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

  const saltSignature = useMemo(
    () =>
      eligibleLines
        .map((l) => l.medicine!.salt_key)
        .sort()
        .join("|"),
    [eligibleLines]
  );

  useEffect(() => { setNearby(null); }, [saltSignature]);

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
      onNearbyChange?.({
        jaKendraName: typed.ja_kendra[0]?.name ?? null,
        govtHospitalName: typed.govt[0]?.name ?? null,
      });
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
            ? "पास के केंद्र देखें और रास्ता पाएँ"
            : "Browse nearby centres and get directions"}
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
