"use client";

import { useState } from "react";
import type { LineResult } from "@/lib/levels";
import { SYMPTOM_GRID } from "@/lib/rules";
import { formatPerUnitPrice } from "@/lib/unit-format";

type Lang = "hi" | "en";

export default function LineDecisionCard({
  line,
  lang,
  busy,
  onResolvePick,
  onEditSearch,
  onSpeak,
}: {
  line: LineResult;
  lang: Lang;
  busy: boolean;
  onResolvePick: (
    lineNo: number,
    ticket: string,
    pick: { icon?: string; choice_index?: number; unsure?: boolean }
  ) => void;
  onEditSearch: (lineNo: number, newQuery: string) => void;
  onSpeak: (text: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(line.read_as || line.input_text || "");

  const badgeColors = {
    green: "bg-emerald-100 text-emerald-900 border-emerald-200",
    amber: "bg-amber-100 text-amber-900 border-amber-200",
    red: "bg-rose-100 text-rose-900 border-rose-200",
    gray: "bg-slate-100 text-slate-800 border-slate-200",
  }[line.display.badge];

  const handleSaveEdit = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = draft.trim();
    if (!clean) return;
    setEditing(false);
    onEditSearch(line.line_no, clean);
  };

  return (
    <div className="rounded-2xl bg-white border border-slate-200 shadow-2xs p-4 space-y-3">
      {/* Top row: line number + name + Edit + Speak */}
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
              {lang === "hi" ? `दवा ${line.line_no}` : `Medicine ${line.line_no}`}
            </span>
            <span
              className={`text-[11px] font-semibold px-2 py-0.5 rounded-full border ${badgeColors}`}
            >
              {lang === "hi" ? line.display.text_hi : line.display.text_en}
            </span>
          </div>

          {line.status !== "confirm_by_symptom" ? (
            <h3 className="text-base font-bold text-slate-900 mt-1 break-words">
              {line.medicine?.prescribed_brand?.name ||
                line.read_as ||
                line.input_text ||
                (lang === "hi" ? "अस्पष्ट दवा" : "Unclear medicine")}
            </h3>
          ) : (
            line.input_text && (
              <h3 className="text-sm font-bold text-slate-800 mt-1 break-words">
                <span className="text-slate-500 font-medium">
                  {lang === "hi" ? "पढ़ा गया / लिखा: " : "Read / Entered: "}
                </span>
                &ldquo;{line.input_text}&rdquo;
              </h3>
            )
          )}

          {line.medicine && (
            <p className="text-xs text-slate-600 mt-0.5">
              {lang === "hi"
                ? line.medicine.display_hi
                : line.medicine.display_en}
              {line.medicine.prescribed_brand?.mrp
                ? ` · ₹${line.medicine.prescribed_brand.mrp} (${line.medicine.prescribed_brand.pack || "pack"})`
                : ""}
              {(() => {
                const pu = formatPerUnitPrice(
                  line.medicine.prescribed_brand?.per_unit,
                  line.medicine.prescribed_brand?.pack,
                  lang
                );
                return pu ? ` · ${pu}` : "";
              })()}
            </p>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => {
              setDraft(line.read_as || line.input_text || "");
              setEditing((v) => !v);
            }}
            className="rounded-full bg-slate-100 hover:bg-slate-200 px-2.5 py-1 text-[11px] font-semibold text-slate-700"
          >
            ✏️ {lang === "hi" ? "बदलें" : "Edit"}
          </button>
          <button
            type="button"
            onClick={() => onSpeak(line.voice_hi)}
            className="rounded-full bg-teal-50 hover:bg-teal-100 border border-teal-200 px-2.5 py-1 text-[11px] font-semibold text-teal-800"
          >
            🔊
          </button>
        </div>
      </div>

      {/* Inline Edit Form (fixes voice mis-hears like Pantocid -> Pan D) */}
      {editing && (
        <form
          onSubmit={handleSaveEdit}
          className="flex items-center gap-2 bg-slate-50 p-2 rounded-xl border border-slate-200"
        >
          <input
            type="text"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder={
              lang === "hi"
                ? "सही दवा का नाम लिखें (जैसे Pan D)"
                : "Type correct medicine (e.g. Pan D)"
            }
            className="flex-1 bg-white rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-500"
          />
          <button
            type="submit"
            disabled={busy}
            className="rounded-lg bg-teal-700 text-white px-3 py-1.5 text-xs font-semibold disabled:opacity-50"
          >
            {lang === "hi" ? "खोजें" : "Check"}
          </button>
        </form>
      )}

      {/* CONFLICT 1: AMBIGUOUS (Strength / Variant Picker) */}
      {line.status === "ambiguous" && line.choices && line.ticket && (
        <div className="space-y-2 pt-1">
          <p className="text-xs font-medium text-amber-900 bg-amber-50 rounded-xl px-3 py-2 border border-amber-200">
            {lang === "hi"
              ? "गलत दवा से बचने के लिए सही विकल्प चुनें, या ऊपर 'बदलें' दबाकर नाम सुधारें:"
              : "Pick the exact match below, or tap Edit above if the name was misheard:"}
          </p>
          <div className="grid gap-1.5">
            {line.choices.map((ch) => (
              <button
                key={ch.index}
                type="button"
                disabled={busy}
                onClick={() =>
                  onResolvePick(line.line_no, line.ticket!, {
                    choice_index: ch.index,
                  })
                }
                className="w-full text-left rounded-xl border border-slate-200 hover:border-teal-400 hover:bg-teal-50/50 px-3 py-2.5 text-xs transition disabled:opacity-50"
              >
                <div className="font-semibold text-slate-900">
                  {ch.example_brand || (lang === "hi" ? ch.display_hi : ch.display_en)}
                </div>
                {ch.example_brand && (
                  <div className="text-[11px] text-slate-500 mt-0.5">
                    {lang === "hi" ? ch.display_hi : ch.display_en}
                  </div>
                )}
              </button>
            ))}
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                onResolvePick(line.line_no, line.ticket!, { unsure: true })
              }
              className="w-full text-left rounded-xl border border-dashed border-slate-300 px-3 py-2 text-xs font-medium text-slate-600 hover:bg-slate-50 disabled:opacity-50"
            >
              ❓ {lang === "hi" ? "पक्का नहीं (डॉक्टर से पूछें)" : "Not sure (Ask e-Sanjeevani doctor)"}
            </button>
          </div>
        </div>
      )}

      {/* CONFLICT 2: CONFIRM BY SYMPTOM (Fixed 12-icon grid; candidate hidden!) */}
      {line.status === "confirm_by_symptom" && line.symptom_check && line.ticket && (
        <div className="space-y-2.5 pt-1">
          <p className="text-xs font-medium text-amber-900 bg-amber-50 rounded-xl px-3 py-2 border border-amber-200">
            {lang === "hi"
              ? line.symptom_check.prompt_hi
              : line.symptom_check.prompt_en}
          </p>
          <div className="grid grid-cols-3 gap-1.5">
            {SYMPTOM_GRID.map((ic) => (
              <button
                key={ic.id}
                type="button"
                disabled={busy}
                onClick={() =>
                  onResolvePick(line.line_no, line.ticket!, { icon: ic.id })
                }
                className="flex flex-col items-center justify-center rounded-xl border border-slate-200 hover:border-teal-500 hover:bg-teal-50/60 p-2 text-center transition disabled:opacity-50"
              >
                <span className="text-lg">{ic.emoji}</span>
                <span className="text-[10px] font-medium text-slate-800 mt-0.5 leading-tight">
                  {lang === "hi" ? ic.label_hi : ic.label_en}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* CONFLICT 3: LOCKED (High-Risk / Banned FDC / Schedule X) */}
      {line.status === "matched" && line.levels?.locked && (
        <div className="rounded-xl bg-rose-50 border border-rose-200 p-3 space-y-1.5 text-xs text-rose-900">
          <p className="font-bold">
            🛑{" "}
            {lang === "hi"
              ? line.levels.locked.text_hi
              : line.levels.locked.text_en}
          </p>
          {line.flags.lock_reasons.length > 0 && (
            <p className="text-[11px] text-rose-800">
              {line.flags.lock_reasons
                .map((r) => `${r.salt} (${r.category})`)
                .join(" · ")}
            </p>
          )}
        </div>
      )}

      {/* MATCHED LEVELS: L1 -> L2 -> L3 -> NPPA */}
      {line.status === "matched" && line.levels && !line.levels.locked && (
        <div className="space-y-2 pt-1">
          {/* Level 1: Govt Free (Read-only guidance, never holds) */}
          {line.levels.L1_free_govt && (
            <div
              className={`rounded-xl border p-3 text-xs ${
                line.levels.L1_free_govt.badge === "green"
                  ? "bg-emerald-50 border-emerald-200 text-emerald-950"
                  : "bg-amber-50 border-amber-200 text-amber-950"
              }`}
            >
              <div className="font-bold flex items-center justify-between">
                <span>
                  🏥 {lang === "hi" ? "स्तर 1 — सरकारी अस्पताल" : "Level 1 — Govt Hospital"}
                </span>
                {line.levels.L1_free_govt.price === 0 && (
                  <span className="rounded-full bg-emerald-700 text-white px-2 py-0.5 text-[11px]">
                    ₹0 FREE
                  </span>
                )}
              </div>
              <p className="mt-1">
                {lang === "hi"
                  ? line.levels.L1_free_govt.text_hi
                  : line.levels.L1_free_govt.text_en}
              </p>
            </div>
          )}

          {/* Level 2: Jan Aushadhi */}
          {line.levels.L2_jan_aushadhi && (
            <div className="rounded-xl bg-teal-50/70 border border-teal-200 p-3 text-xs text-teal-950 space-y-1">
              <div className="font-bold flex items-center justify-between gap-2">
                <span>
                  🏛 {lang === "hi" ? "स्तर 2 — जन औषधि (PMBJP)" : "Level 2 — Jan Aushadhi"}
                </span>
                <div className="text-right shrink-0">
                  <span className="font-mono text-sm font-bold text-teal-900">
                    ₹{line.levels.L2_jan_aushadhi.mrp}
                    {line.levels.L2_jan_aushadhi.unit_size
                      ? ` / ${line.levels.L2_jan_aushadhi.unit_size}`
                      : ""}
                  </span>
                  {(() => {
                    const pu = formatPerUnitPrice(
                      line.levels.L2_jan_aushadhi.per_unit,
                      `${line.levels.L2_jan_aushadhi.unit_size || ""} ${line.levels.L2_jan_aushadhi.generic_name || ""}`,
                      lang
                    );
                    return pu ? (
                      <div className="font-mono text-[11px] font-semibold text-teal-700">
                        {pu}
                      </div>
                    ) : null;
                  })()}
                </div>
              </div>
              <p className="text-[11px] text-teal-900">
                Code #{line.levels.L2_jan_aushadhi.drug_code} ·{" "}
                {line.levels.L2_jan_aushadhi.generic_name}
              </p>
              {line.levels.L2_jan_aushadhi.save_pct &&
                line.levels.L2_jan_aushadhi.save_pct > 0 && (
                  <p className="text-[11px] font-semibold text-emerald-800">
                    ✅{" "}
                    {lang === "hi"
                      ? `लगभग ${line.levels.L2_jan_aushadhi.save_pct}% सस्ता`
                      : `Saves ~${line.levels.L2_jan_aushadhi.save_pct}% per unit`}
                  </p>
                )}
              {line.levels.L2_jan_aushadhi.token_note_en && (
                <p className="text-[11px] text-amber-900 bg-amber-50 rounded-lg px-2 py-1 border border-amber-200/80">
                  📋 Schedule {line.flags.rx_schedule}:{" "}
                  {lang === "hi"
                    ? line.levels.L2_jan_aushadhi.token_note_hi
                    : line.levels.L2_jan_aushadhi.token_note_en}
                </p>
              )}
            </div>
          )}

          {/* Level 3: Cheaper Identical Brands */}
          {line.levels.L3_cheaper_brand &&
            line.levels.L3_cheaper_brand.brands.length > 0 && (
              <div className="rounded-xl bg-slate-50 border border-slate-200 p-3 text-xs space-y-1.5">
                <div className="font-bold text-slate-800">
                  💊 {lang === "hi" ? "स्तर 3 — सस्ते समान ब्रांड" : "Level 3 — Cheaper Identical Brands"}
                </div>
                <ul className="space-y-1">
                  {line.levels.L3_cheaper_brand.brands.map((b) => (
                    <li
                      key={b.brand_id}
                      className="flex items-center justify-between gap-2 text-[11px]"
                    >
                      <span className="text-slate-800 truncate">
                        {b.name}
                        {b.manufacturer ? ` (${b.manufacturer})` : ""}
                      </span>
                      <span className="font-mono font-semibold text-slate-900 shrink-0">
                        ₹{b.mrp}
                        {(() => {
                          const pu = formatPerUnitPrice(b.per_unit, b.pack, lang);
                          return pu ? (
                            <span className="text-slate-500 font-normal">
                              {" "}
                              ({pu})
                            </span>
                          ) : null;
                        })()}
                      </span>
                    </li>
                  ))}
                </ul>
                <p className="text-[10px] text-slate-500">
                  {lang === "hi"
                    ? line.levels.L3_cheaper_brand.note_hi
                    : line.levels.L3_cheaper_brand.note_en}
                </p>
              </div>
            )}
        </div>
      )}

      {/* NPPA Legal Price Ceiling (shown EVEN for locked medicines!) */}
      {line.status === "matched" && line.levels?.nppa && (
        <div className="rounded-xl bg-indigo-50/70 border border-indigo-200 px-3 py-2 text-[11px] text-indigo-950">
          ⚖️ {lang === "hi" ? line.levels.nppa.text_hi : line.levels.nppa.text_en}
        </div>
      )}

      {/* UNSURE / NOT FOUND -> prompt to edit or use e-Sanjeevani */}
      {(line.status === "unsure" || line.status === "not_found") && (
        <p className="text-xs text-slate-600 bg-slate-50 rounded-xl px-3 py-2 border border-slate-200">
          {lang === "hi"
            ? "ऊपर '✏️ बदलें' दबाकर सही नाम लिखें, या नीचे ई-संजीवनी पर मुफ़्त डॉक्टर से पूछें।"
            : "Tap '✏️ Edit' above to correct the medicine name, or consult e-Sanjeevani below."}
        </p>
      )}
    </div>
  );
}
