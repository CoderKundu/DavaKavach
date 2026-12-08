"use client";

import { useEffect, useMemo, useState } from "react";
import type { LineResult } from "@/lib/levels";
import type { NearbyResult } from "@/lib/places";
import { Hospital, LocateFixed, MapPin, Navigation, Phone, Pill, Search } from "lucide-react";
import { Badge, Button, ButtonLink, IconTile, Notice, cx } from "@/components/ui";
type Lang = "hi" | "en";

export default function NearbyPlacesPanel({
  lines,
  lang,
}: {
  lines: LineResult[];
  lang: Lang;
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

  const hi = lang === "hi";
  const originText =
    nearby?.origin_label === "Current GPS location"
      ? hi
        ? "आपकी अभी की जगह"
        : "Your current location"
      : nearby?.origin_label;
  const distance = (km: number, approx: boolean) =>
    `${approx ? "~" : ""}${km.toFixed(1)} ${hi ? "किमी" : "km"}`;

  const tabCls = (on: boolean) =>
    cx(
      "flex min-h-11 items-center justify-center gap-1.5 rounded-xl px-2 text-[15px] font-bold transition",
      on ? "bg-white text-brand-800 shadow-card" : "text-ink-600 hover:text-ink-900"
    );

  return (
    <section
      id="nearby-stores-section"
      aria-labelledby="nearby-h"
      className="scroll-mt-20 space-y-4 rounded-card border border-line bg-card p-4 shadow-card"
    >
      <div className="flex items-start gap-3">
        <IconTile icon={MapPin} tone="free" />
        <div className="min-w-0">
          <h2 id="nearby-h" className="text-lg font-bold leading-tight text-ink-900">
            {hi ? "पास की दुकान और अस्पताल" : "Nearby stores and hospitals"}
          </h2>
          <p className="text-[15px] text-ink-600">
            {hi ? "जन औषधि केंद्र और सरकारी अस्पताल का रास्ता" : "Directions to Jan Aushadhi Kendras and govt hospitals"}
          </p>
        </div>
      </div>

      {/* Where are you: location or PIN code */}
      <div className="space-y-2.5">
        <Button
          variant="secondary"
          full
          icon={LocateFixed}
          loading={loading}
          onClick={handleUseGps}
        >
          {loading
            ? hi
              ? "खोज रहे हैं…"
              : "Finding…"
            : hi
              ? "मेरी जगह से खोजें"
              : "Use my location"}
        </Button>

        <form onSubmit={handlePincodeSubmit} className="flex gap-2">
          <label htmlFor="nearby-pin" className="sr-only">
            {hi ? "पिन कोड" : "PIN code"}
          </label>
          <input
            id="nearby-pin"
            type="text"
            inputMode="numeric"
            autoComplete="postal-code"
            maxLength={6}
            value={pincode}
            onChange={(e) => setPincode(e.target.value.replace(/\D/g, ""))}
            placeholder={hi ? "या पिन कोड लिखें" : "Or type PIN code"}
            className="tabular min-h-12 min-w-0 flex-1 rounded-control border-2 border-line-strong bg-white px-3.5 text-[17px] text-ink-900 placeholder:text-ink-500 focus:border-brand-600 focus:outline-none"
          />
          <Button type="submit" variant="secondary" icon={Search} disabled={loading}>
            {hi ? "खोजें" : "Search"}
          </Button>
        </form>
      </div>

      {errorMsg && <Notice tone="danger">{errorMsg}</Notice>}

      {nearby && (
        <div className="space-y-3" aria-live="polite">
          <p className="flex items-center gap-1.5 text-sm text-ink-500">
            <MapPin size={15} aria-hidden="true" />
            {originText} · {hi ? `${nearby.radius_used_km} किमी तक` : `within ${nearby.radius_used_km} km`}
          </p>

          <div role="tablist" aria-label={hi ? "जगह का प्रकार" : "Type of place"} className="grid grid-cols-2 gap-1 rounded-2xl bg-ink-900/[0.06] p-1">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "ja_kendra"}
              onClick={() => setActiveTab("ja_kendra")}
              className={tabCls(activeTab === "ja_kendra")}
            >
              <Pill size={18} aria-hidden="true" />
              {hi ? "जन औषधि" : "Jan Aushadhi"}
              <span className="tabular text-ink-500">({Math.min(nearby.ja_kendra.length, 4)})</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "govt"}
              onClick={() => setActiveTab("govt")}
              className={tabCls(activeTab === "govt")}
            >
              <Hospital size={18} aria-hidden="true" />
              {hi ? "मुफ़्त अस्पताल" : "Free hospital"}
              <span className="tabular text-ink-500">({Math.min(nearby.govt.length, 4)})</span>
            </button>
          </div>

          {activeTab === "ja_kendra" && (
            <ul className="space-y-2.5" role="tabpanel">
              {nearby.ja_kendra.length === 0 ? (
                <li>
                  <Notice tone="neutral">
                    {hi
                      ? "यहाँ पास में जन औषधि केंद्र नहीं मिला। दूसरा पिन कोड आज़माएँ।"
                      : "No Jan Aushadhi Kendra found nearby. Try another PIN code."}
                  </Notice>
                </li>
              ) : (
                nearby.ja_kendra.slice(0, 4).map((k, idx) => (
                  <li key={k.place_id} className="space-y-3 rounded-2xl border border-line bg-white p-3.5">
                    <div className="flex items-start gap-3">
                      <span
                        aria-hidden="true"
                        className="tabular grid h-8 w-8 shrink-0 place-items-center rounded-full bg-brand-100 text-[15px] font-bold text-brand-800"
                      >
                        {idx + 1}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="font-bold leading-snug text-ink-900">{k.name}</div>
                        <div className="mt-1 flex flex-wrap items-center gap-1.5">
                          <Badge tone="brand">{hi ? "जन औषधि" : "Jan Aushadhi"}</Badge>
                          {k.is_demo && <Badge tone="warn">{hi ? "डेमो दुकान" : "Demo store"}</Badge>}
                          {k.code && <span className="text-sm text-ink-500">{hi ? "कोड" : "Code"} {k.code}</span>}
                        </div>
                      </div>
                      <span className="tabular shrink-0 text-[15px] font-bold text-ink-900">
                        {distance(k.distance_km, k.distance_approx)}
                      </span>
                    </div>
                    {k.address && <p className="text-[15px] leading-snug text-ink-600">{k.address}</p>}
                    <div className="flex flex-wrap items-center gap-2">
                      <ButtonLink href={k.directions_url} external variant="secondary" size="sm" icon={Navigation}>
                        {hi ? "रास्ता" : "Directions"}
                      </ButtonLink>
                      {k.phone && (
                        <ButtonLink href={`tel:${k.phone}`} variant="ghost" size="sm" icon={Phone}>
                          <span className="tabular">{k.phone}</span>
                        </ButtonLink>
                      )}
                    </div>
                  </li>
                ))
              )}
            </ul>
          )}

          {activeTab === "govt" && (
            <ul className="space-y-2.5" role="tabpanel">
              {nearby.govt.length === 0 ? (
                <li>
                  <Notice tone="neutral">
                    {hi
                      ? "इन दवाओं के लिए पास का सरकारी अस्पताल नहीं मिला।"
                      : "No nearby govt hospital lists these medicines as free."}
                  </Notice>
                </li>
              ) : (
                nearby.govt.slice(0, 4).map((g) => (
                  <li key={g.place_id} className="space-y-3 rounded-2xl border border-line bg-white p-3.5">
                    <div className="flex items-start gap-3">
                      <IconTile icon={Hospital} tone="free" size="sm" />
                      <div className="min-w-0 flex-1">
                        <div className="font-bold leading-snug text-ink-900">{g.name}</div>
                        <div className="text-sm text-ink-500">{facilityName(g.facility_level, hi)}</div>
                      </div>
                      <span className="tabular shrink-0 text-[15px] font-bold text-ink-900">
                        {distance(g.distance_km, g.distance_approx)}
                      </span>
                    </div>

                    {g.free_for.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {g.free_for.map((sk) => {
                          const isExact = g.free_kind[sk] === "exact";
                          return (
                            <span
                              key={sk}
                              className={cx(
                                "inline-flex items-center rounded-full px-2.5 py-0.5 text-sm font-bold",
                                isExact ? "bg-free-100 text-free-800" : "bg-warn-100 text-warn-800"
                              )}
                            >
                              {isExact ? (hi ? "मुफ़्त: " : "Free: ") : hi ? "शायद: " : "Maybe: "}
                              {labelBySalt.get(sk) || sk}
                            </span>
                          );
                        })}
                      </div>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <ButtonLink href={g.directions_url} external variant="secondary" size="sm" icon={Navigation}>
                        {hi ? "रास्ता" : "Directions"}
                      </ButtonLink>
                      <span className="text-sm text-ink-500">
                        {hi ? "पर्ची लेकर सीधे जाएँ" : "Walk in with your prescription"}
                      </span>
                    </div>
                  </li>
                ))
              )}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}

/** Plain names for facility codes (no DH / CHC / PHC jargon). */
function facilityName(level: string, hi: boolean): string {
  const lv = (level || "").toUpperCase();
  const names: Record<string, [string, string]> = {
    DH: ["ज़िला अस्पताल", "District hospital"],
    SDH: ["उप-ज़िला अस्पताल", "Sub-district hospital"],
    CHC: ["सामुदायिक स्वास्थ्य केंद्र", "Community health centre"],
    PHC: ["प्राथमिक स्वास्थ्य केंद्र", "Primary health centre"],
    UPHC: ["शहरी स्वास्थ्य केंद्र", "Urban health centre"],
    SC: ["उप स्वास्थ्य केंद्र", "Health sub-centre"],
    SHC: ["उप स्वास्थ्य केंद्र", "Health sub-centre"],
    HSC: ["उप स्वास्थ्य केंद्र", "Health sub-centre"],
  };
  const hit = names[lv];
  if (hit) return hi ? hit[0] : hit[1];
  return hi ? "सरकारी अस्पताल" : "Government hospital";
}
