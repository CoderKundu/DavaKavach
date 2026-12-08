"use client";

import { useState, type ReactNode } from "react";
import {
  ChevronDown,
  ChevronRight,
  CircleHelp,
  FileText,
  Hospital,
  Lock,
  Pencil,
  Pill,
  Search,
  Tablets,
  TriangleAlert,
  Volume2,
} from "lucide-react";
import type { LineResult } from "@/lib/levels";
import { SYMPTOM_GRID } from "@/lib/rules";
import { formatPerUnitPrice } from "@/lib/unit-format";
import {
  Badge,
  Button,
  Card,
  IconTile,
  Notice,
  OrDivider,
  cx,
  type Icon,
  type Tone,
} from "@/components/ui";

type Lang = "hi" | "en";

/** One way to get the medicine, already in plain words. */
interface Option {
  key: string;
  icon: Icon;
  tone: Tone;
  title: string;
  sentence: string | null;
  price: string | null;
  priceSub: string | null;
  extra?: ReactNode;
}

const STATUS_TONE: Record<LineResult["display"]["badge"], Tone> = {
  green: "free",
  amber: "warn",
  red: "danger",
  gray: "neutral",
};

function OptionBlock({ opt, best }: { opt: Option; best: boolean }) {
  const box: Record<Tone, string> = {
    free: "border-free-200 bg-free-50",
    brand: "border-brand-200 bg-brand-50",
    warn: "border-warn-200 bg-warn-50",
    danger: "border-danger-200 bg-danger-50",
    neutral: "border-line bg-white",
  };
  return (
    <div
      className={cx(
        "rounded-2xl border p-3.5",
        best ? cx("border-2", box[opt.tone]) : "border-line bg-white"
      )}
    >
      <div className="flex items-start gap-3">
        <IconTile icon={opt.icon} tone={opt.tone} size={best ? "md" : "sm"} />
        <div className="min-w-0 flex-1">
          <div className={cx("font-bold leading-snug text-ink-900", best ? "text-[17px]" : "text-base")}>
            {opt.title}
          </div>
          {opt.sentence && (
            <p className="mt-0.5 text-[15px] leading-snug text-ink-700">{opt.sentence}</p>
          )}
        </div>
        {opt.price && (
          <div className="shrink-0 text-right">
            <div
              className={cx(
                "tabular font-extrabold leading-none text-ink-900",
                best ? "text-2xl" : "text-lg"
              )}
            >
              {opt.price}
            </div>
            {opt.priceSub && (
              <div className="tabular mt-1 text-[13px] font-medium text-ink-500">{opt.priceSub}</div>
            )}
          </div>
        )}
      </div>
      {opt.extra && <div className="mt-2.5">{opt.extra}</div>}
    </div>
  );
}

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
  const hi = lang === "hi";

  const handleSaveEdit = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = draft.trim();
    if (!clean) return;
    setEditing(false);
    onEditSearch(line.line_no, clean);
  };

  const openEdit = () => {
    setDraft(line.read_as || line.input_text || "");
    setEditing((v) => !v);
  };

  const levels = line.levels;
  const isMatched = line.status === "matched" && !!levels;
  const locked = isMatched ? levels!.locked : null;

  /* ---------- Build the options, best first (presentation only) ---------- */
  const options: Option[] = [];
  let otherBrands: NonNullable<NonNullable<LineResult["levels"]>["L3_cheaper_brand"]>["brands"] = [];

  if (isMatched && !locked) {
    const L1 = levels!.L1_free_govt;
    const L2 = levels!.L2_jan_aushadhi;
    const L3 = levels!.L3_cheaper_brand;

    if (L1 && L1.badge === "green" && L1.price === 0) {
      options.push({
        key: "free",
        icon: Hospital,
        tone: "free",
        title: hi ? "सरकारी अस्पताल में मुफ़्त" : "Free at a government hospital",
        sentence: hi ? L1.text_hi : L1.text_en,
        price: "₹0",
        priceSub: hi ? "मुफ़्त" : "free",
      });
    }

    if (L2) {
      const pu = formatPerUnitPrice(
        L2.per_unit,
        `${L2.unit_size || ""} ${L2.generic_name || ""}`,
        lang
      );
      const save =
        L2.save_pct && L2.save_pct > 0
          ? hi
            ? `वही दवा, लगभग ${L2.save_pct}% सस्ती।`
            : `Same medicine, about ${L2.save_pct}% cheaper.`
          : hi
            ? "वही दवा, सरकारी दाम पर।"
            : "Same medicine at the government price.";
      const note = hi ? L2.token_note_hi : L2.token_note_en;
      options.push({
        key: "ja",
        icon: Pill,
        tone: "brand",
        title: hi ? "जन औषधि केंद्र" : "Jan Aushadhi Kendra",
        sentence: save,
        price: `₹${L2.mrp}`,
        priceSub: [L2.unit_size ? (hi ? `${L2.unit_size} का पैक` : `pack of ${L2.unit_size}`) : null, pu]
          .filter(Boolean)
          .join(" · ") || (hi ? "प्रति पैक" : "per pack"),
        extra: note ? (
          <p className="flex items-start gap-2 rounded-xl bg-white/70 px-3 py-2 text-[15px] leading-snug text-warn-800">
            <FileText size={18} className="mt-0.5 shrink-0" aria-hidden="true" />
            <span>{note}</span>
          </p>
        ) : null,
      });
    }

    if (L3 && L3.brands.length > 0) {
      const sorted = [...L3.brands].sort((a, b) => a.per_unit - b.per_unit);
      const cheapest = sorted[0];
      otherBrands = sorted.slice(1);
      const pu = formatPerUnitPrice(cheapest.per_unit, cheapest.pack, lang);
      options.push({
        key: "brand",
        icon: Tablets,
        tone: "neutral",
        title: hi ? `सस्ता ब्रांड: ${cheapest.name}` : `Cheaper brand: ${cheapest.name}`,
        sentence: hi
          ? "वही दवा, वही ताक़त, किसी भी दवा दुकान पर।"
          : "Same medicine and strength, at any chemist.",
        price: `₹${cheapest.mrp}`,
        priceSub: [cheapest.pack, pu].filter(Boolean).join(" · ") || (hi ? "प्रति पैक" : "per pack"),
      });
    }

    if (L1 && !(L1.badge === "green" && L1.price === 0)) {
      // Free without a strength match: an amber hint only, never a green answer.
      options.push({
        key: "free-hint",
        icon: Hospital,
        tone: "warn",
        title: hi ? "सरकारी अस्पताल में शायद मुफ़्त" : "Maybe free at a government hospital",
        sentence: hi ? L1.text_hi : L1.text_en,
        price: null,
        priceSub: null,
      });
    }
  }

  const best = options[0] ?? null;
  const second = options[1] ?? null;
  const folded = options.slice(2);
  const L2 = isMatched ? levels!.L2_jan_aushadhi : null;
  const L3note = isMatched && levels!.L3_cheaper_brand ? (hi ? levels!.L3_cheaper_brand.note_hi : levels!.L3_cheaper_brand.note_en) : null;
  const nppaText = isMatched && levels!.nppa ? (hi ? levels!.nppa.text_hi : levels!.nppa.text_en) : null;
  const hasMore =
    folded.length > 0 ||
    otherBrands.length > 0 ||
    !!nppaText ||
    !!L2 ||
    (!!locked && line.flags.lock_reasons.length > 0);

  const name =
    line.medicine?.prescribed_brand?.name ||
    line.read_as ||
    line.input_text ||
    (hi ? "अस्पष्ट दवा" : "Unclear medicine");

  const prescribedPu = line.medicine
    ? formatPerUnitPrice(
        line.medicine.prescribed_brand?.per_unit,
        line.medicine.prescribed_brand?.pack,
        lang
      )
    : null;

  return (
    <Card as="article" className="space-y-3.5" aria-label={hi ? `दवा ${line.line_no}` : `Medicine ${line.line_no}`}>
      {/* Header: number, status, name, listen, edit */}
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-semibold text-ink-500">
              {hi ? `दवा ${line.line_no}` : `Medicine ${line.line_no}`}
            </span>
            <Badge tone={STATUS_TONE[line.display.badge]}>
              {hi ? line.display.text_hi : line.display.text_en}
            </Badge>
          </div>

          {line.status !== "confirm_by_symptom" ? (
            <h3 className="mt-1 break-words text-xl font-bold leading-snug text-ink-900">{name}</h3>
          ) : (
            line.input_text && (
              <h3 className="mt-1 break-words text-lg font-bold leading-snug text-ink-900">
                <span className="font-medium text-ink-500">{hi ? "पढ़ा गया: " : "We read: "}</span>
                &ldquo;{line.input_text}&rdquo;
              </h3>
            )
          )}

          {line.medicine && (
            <p className="mt-0.5 text-[15px] leading-snug text-ink-600">
              {hi ? line.medicine.display_hi : line.medicine.display_en}
              {line.medicine.prescribed_brand?.mrp ? (
                <>
                  {" · "}
                  <span className="tabular">
                    {hi ? "लिखी दवा " : "Prescribed "}₹{line.medicine.prescribed_brand.mrp}
                    {line.medicine.prescribed_brand.pack ? ` (${line.medicine.prescribed_brand.pack})` : ""}
                  </span>
                </>
              ) : null}
              {prescribedPu ? <span className="tabular">{` · ${prescribedPu}`}</span> : null}
            </p>
          )}
        </div>

        <button
          type="button"
          onClick={() => onSpeak(line.voice_hi)}
          className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-full bg-brand-50 px-3.5 text-[15px] font-bold text-brand-800 hover:bg-brand-100"
        >
          <Volume2 size={18} aria-hidden="true" />
          {hi ? "सुनें" : "Listen"}
        </button>
      </div>

      {/* Edit name (fixes mis-hears like Pantocid -> Pan D) */}
      {editing ? (
        <form onSubmit={handleSaveEdit} className="space-y-2 rounded-2xl border border-line bg-surface p-3">
          <label htmlFor={`edit-${line.line_no}`} className="block text-[15px] font-semibold text-ink-700">
            {hi ? "सही दवा का नाम लिखें" : "Type the correct medicine name"}
          </label>
          <div className="flex gap-2">
            <input
              id={`edit-${line.line_no}`}
              type="text"
              value={draft}
              autoFocus
              onChange={(e) => setDraft(e.target.value)}
              placeholder={hi ? "जैसे Pan D" : "e.g. Pan D"}
              className="min-h-12 min-w-0 flex-1 rounded-control border-2 border-line-strong bg-white px-3.5 text-[17px] text-ink-900 placeholder:text-ink-500 focus:border-brand-600 focus:outline-none"
            />
            <Button type="submit" icon={Search} loading={busy}>
              {hi ? "खोजें" : "Check"}
            </Button>
          </div>
          <button
            type="button"
            onClick={() => setEditing(false)}
            className="min-h-11 text-[15px] font-semibold text-ink-600 hover:text-ink-900"
          >
            {hi ? "रहने दें" : "Never mind"}
          </button>
        </form>
      ) : (
        <button
          type="button"
          onClick={openEdit}
          aria-expanded={editing}
          className="-mt-1 inline-flex min-h-11 items-center gap-1.5 rounded-full px-1 text-[15px] font-semibold text-brand-700 hover:underline"
        >
          <Pencil size={16} aria-hidden="true" />
          {hi ? "नाम गलत है? बदलें" : "Wrong name? Edit"}
        </button>
      )}

      {/* AMBIGUOUS: pick the exact strength / variant */}
      {line.status === "ambiguous" && line.choices && line.ticket && (
        <div className="space-y-2.5">
          <Notice tone="warn">
            {hi
              ? "ग़लत दवा से बचने के लिए अपनी पर्ची वाली दवा चुनें।"
              : "To avoid the wrong medicine, pick the one on your prescription."}
          </Notice>
          <div className="grid gap-2">
            {line.choices.map((ch) => (
              <button
                key={ch.index}
                type="button"
                disabled={busy}
                onClick={() => onResolvePick(line.line_no, line.ticket!, { choice_index: ch.index })}
                className="flex min-h-14 w-full items-center gap-3 rounded-2xl border-2 border-line bg-white px-4 py-3 text-left transition hover:border-brand-300 hover:bg-brand-50 active:scale-[0.99] disabled:opacity-50"
              >
                <span className="min-w-0 flex-1">
                  <span className="block font-bold text-ink-900">
                    {ch.example_brand || (hi ? ch.display_hi : ch.display_en)}
                  </span>
                  {ch.example_brand && (
                    <span className="mt-0.5 block text-[15px] text-ink-600">
                      {hi ? ch.display_hi : ch.display_en}
                    </span>
                  )}
                </span>
                <ChevronRight size={20} className="shrink-0 text-ink-500" aria-hidden="true" />
              </button>
            ))}
            <button
              type="button"
              disabled={busy}
              onClick={() => onResolvePick(line.line_no, line.ticket!, { unsure: true })}
              className="flex min-h-14 w-full items-center gap-3 rounded-2xl border-2 border-dashed border-line-strong bg-white px-4 py-3 text-left font-semibold text-ink-700 hover:bg-surface disabled:opacity-50"
            >
              <CircleHelp size={22} className="shrink-0 text-ink-500" aria-hidden="true" />
              {hi ? "पक्का नहीं पता — डॉक्टर से पूछें" : "Not sure — ask a doctor"}
            </button>
          </div>
        </div>
      )}

      {/* CONFIRM BY SYMPTOM: fixed picture grid, candidate stays hidden */}
      {line.status === "confirm_by_symptom" && line.symptom_check && line.ticket && (
        <div className="space-y-2.5">
          <Notice tone="warn">{hi ? line.symptom_check.prompt_hi : line.symptom_check.prompt_en}</Notice>
          <div className="grid grid-cols-3 gap-2">
            {SYMPTOM_GRID.map((ic) => (
              <button
                key={ic.id}
                type="button"
                disabled={busy}
                onClick={() => onResolvePick(line.line_no, line.ticket!, { icon: ic.id })}
                className="flex min-h-24 flex-col items-center justify-center gap-1.5 rounded-2xl border-2 border-line bg-white px-1.5 py-2.5 text-center transition hover:border-brand-300 hover:bg-brand-50 active:scale-[0.98] disabled:opacity-50"
              >
                <span className="text-3xl leading-none" aria-hidden="true">
                  {ic.emoji}
                </span>
                <span className="text-[15px] font-semibold leading-tight text-ink-900">
                  {hi ? ic.label_hi : ic.label_en}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* LOCKED: never switched, safety text always visible */}
      {locked && (
        <div role="note" className="rounded-2xl border-2 border-danger-200 bg-danger-50 p-3.5 text-danger-800">
          <div className="flex items-start gap-3">
            <IconTile icon={Lock} tone="danger" size="sm" />
            <div className="min-w-0 flex-1 space-y-1">
              <div className="font-bold leading-snug">
                {hi ? "यह दवा नहीं बदली जा सकती" : "This medicine cannot be switched"}
              </div>
              <p className="text-[15px] leading-snug">{hi ? locked.text_hi : locked.text_en}</p>
              <p className="text-[15px] font-semibold leading-snug">
                {hi ? "डॉक्टर की लिखी दवा ही लें।" : "Take only what your doctor prescribed."}
              </p>
            </div>
          </div>
        </div>
      )}

      {/* MATCHED: one best answer, then "or", rest folded */}
      {best && (
        <div className="space-y-2.5">
          <OptionBlock opt={best} best />
          {second && (
            <>
              <OrDivider lang={lang} />
              <OptionBlock opt={second} best={false} />
            </>
          )}
        </div>
      )}

      {isMatched && !locked && !best && (
        <Notice tone="neutral">
          {hi
            ? "इस दवा का सस्ता विकल्प अभी नहीं मिला। डॉक्टर की लिखी दवा ही लें।"
            : "No cheaper option found for this medicine yet. Take what your doctor prescribed."}
        </Notice>
      )}

      {/* Everything else: folded */}
      {hasMore && (
        <details className="group rounded-2xl border border-line bg-surface">
          <summary className="flex min-h-12 items-center justify-between gap-2 px-4 text-[15px] font-bold text-brand-800">
            <span>
              {folded.length + otherBrands.length > 0
                ? hi
                  ? `और विकल्प (${folded.length + otherBrands.length})`
                  : `More options (${folded.length + otherBrands.length})`
                : hi
                  ? "और जानकारी"
                  : "More details"}
            </span>
            <ChevronDown size={20} className="shrink-0 transition group-open:rotate-180" aria-hidden="true" />
          </summary>
          <div className="space-y-2.5 px-3 pb-3">
            {folded.map((opt) => (
              <OptionBlock key={opt.key} opt={opt} best={false} />
            ))}

            {otherBrands.length > 0 && (
              <div className="rounded-2xl border border-line bg-white p-3.5">
                <div className="mb-1.5 font-bold text-ink-900">
                  {hi ? "दूसरे सस्ते ब्रांड" : "Other cheaper brands"}
                </div>
                <ul className="divide-y divide-line">
                  {otherBrands.map((b) => {
                    const pu = formatPerUnitPrice(b.per_unit, b.pack, lang);
                    return (
                      <li key={b.brand_id} className="flex items-center justify-between gap-3 py-2 text-[15px]">
                        <span className="min-w-0 text-ink-900">
                          {b.name}
                          {b.manufacturer ? <span className="text-ink-500"> · {b.manufacturer}</span> : null}
                        </span>
                        <span className="shrink-0 text-right">
                          <span className="tabular block font-bold text-ink-900">₹{b.mrp}</span>
                          {(b.pack || pu) && (
                            <span className="tabular block text-[13px] text-ink-500">
                              {[b.pack, pu].filter(Boolean).join(" · ")}
                            </span>
                          )}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}

            {L3note && <p className="px-1 text-[15px] leading-snug text-ink-600">{L3note}</p>}

            {nppaText && (
              <p className="flex items-start gap-2 px-1 text-[15px] leading-snug text-ink-700">
                <TriangleAlert size={18} className="mt-0.5 shrink-0 text-ink-500" aria-hidden="true" />
                <span>
                  <span className="font-semibold">{hi ? "सरकार का तय अधिकतम दाम: " : "Highest legal price: "}</span>
                  {nppaText}
                </span>
              </p>
            )}

            {L2 && (
              <p className="px-1 text-[13px] text-ink-500">
                {hi ? "जन औषधि कोड" : "Jan Aushadhi code"} {L2.drug_code} · {L2.generic_name}
              </p>
            )}

            {locked && line.flags.lock_reasons.length > 0 && (
              <p className="px-1 text-[13px] text-ink-500">
                {line.flags.lock_reasons.map((r) => `${r.salt} (${r.category})`).join(" · ")}
              </p>
            )}
          </div>
        </details>
      )}

      {/* UNSURE / NOT FOUND */}
      {(line.status === "unsure" || line.status === "not_found") && (
        <Notice
          tone="neutral"
          icon={CircleHelp}
          action={
            !editing && (
              <Button variant="secondary" size="sm" icon={Pencil} onClick={openEdit}>
                {hi ? "नाम लिखें" : "Type the name"}
              </Button>
            )
          }
        >
          {hi
            ? "यह दवा पक्की नहीं हुई। सही नाम लिखें, या नीचे सरकारी डॉक्टर से मुफ़्त पूछें।"
            : "We could not confirm this medicine. Type the correct name, or ask a free government doctor below."}
        </Notice>
      )}
    </Card>
  );
}
