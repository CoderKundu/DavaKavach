"use client";

/**
 * DavaKavach UI kit: the only building blocks patient screens should use.
 * Rules this kit encodes (see docs/DESIGN_SYSTEM.md):
 *  - one primary button per screen, at least 48px tall (56px for the main one)
 *  - icon + words together ("pictures before words"), never colour alone
 *  - text 15px minimum in the patient app, 17px body
 *  - every screen has Listen (सुनें) and the Hindi/English switch in the top bar
 */

import Link from "next/link";
import { useEffect, useState, type ComponentType, type ReactNode } from "react";
import {
  ArrowLeft,
  CircleAlert,
  CircleCheck,
  Info,
  LoaderCircle,
  Square,
  TriangleAlert,
  Volume2,
  type LucideProps,
} from "lucide-react";
import { useLang, type Lang } from "@/lib/useLang";
import { speak, stopSpeaking } from "@/lib/speech";

export type Bi = { hi: string; en: string };
export type Tone = "neutral" | "brand" | "free" | "warn" | "danger";
export type Icon = ComponentType<LucideProps>;

export function cx(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(" ");
}

export function pick(lang: Lang, text: Bi): string {
  return lang === "hi" ? text.hi : text.en;
}

/* ------------------------------------------------------------------ */
/* Brand                                                               */
/* ------------------------------------------------------------------ */

/** Shield ("kavach") with a medical cross; saffron top edge. */
export function Logo({ size = 36, className }: { size?: number; className?: string }) {
  return (
    <svg
      viewBox="0 0 40 40"
      width={size}
      height={size}
      aria-hidden="true"
      className={cx("shrink-0", className)}
    >
      <path
        d="M20 3.5 33.5 8.2v10.6c0 8.6-5.7 15-13.5 17.7C12.2 33.8 6.5 27.4 6.5 18.8V8.2L20 3.5Z"
        fill="#0b3d91"
      />
      <path d="M20 3.5 33.5 8.2v10.6c0 8.6-5.7 15-13.5 17.7V3.5Z" fill="#082760" opacity=".45" />
      <rect x="17.4" y="12.2" width="5.2" height="15.6" rx="1.6" fill="#fff" />
      <rect x="12.2" y="17.4" width="15.6" height="5.2" rx="1.6" fill="#fff" />
      <path
        d="M6.5 8.2 20 3.5l13.5 4.7"
        fill="none"
        stroke="#f08c1a"
        strokeWidth="2.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function Wordmark({ lang }: { lang: Lang }) {
  return (
    <span className="flex items-center gap-2 min-w-0">
      <Logo size={34} />
      <span className="leading-none min-w-0">
        <span className="block text-[19px] font-extrabold tracking-tight text-brand-800 truncate">
          {lang === "hi" ? "दवा-कवच" : "DavaKavach"}
        </span>
        <span className="block text-[13px] font-medium text-ink-500 truncate mt-0.5">
          {lang === "hi" ? "DavaKavach" : "दवा-कवच"}
        </span>
      </span>
    </span>
  );
}

/* ------------------------------------------------------------------ */
/* Top bar: back, brand or title, Listen, language                     */
/* ------------------------------------------------------------------ */

export function LangToggle({ lang, onChange }: { lang: Lang; onChange: (l: Lang) => void }) {
  return (
    <div
      role="group"
      aria-label="भाषा / Language"
      className="inline-flex shrink-0 rounded-full bg-ink-900/[0.06] p-1"
    >
      {(["hi", "en"] as const).map((l) => (
        <button
          key={l}
          type="button"
          aria-pressed={lang === l}
          onClick={() => onChange(l)}
          className={cx(
            "min-h-9 min-w-11 rounded-full px-3 text-[15px] font-bold transition",
            lang === l ? "bg-white text-brand-800 shadow-card" : "text-ink-600 hover:text-ink-900"
          )}
        >
          {l === "hi" ? "हिंदी" : "EN"}
        </button>
      ))}
    </div>
  );
}

export function ListenButton({
  text,
  lang,
  label,
  variant = "pill",
  className,
}: {
  /** What to read. A Bi object reads the current language. */
  text: string | Bi;
  lang: Lang;
  /** Override the visible label (default सुनें / Listen). */
  label?: Bi;
  /** pill: white outline (top bar, cards). icon: 44px round, label for screen readers only. */
  variant?: "pill" | "icon" | "soft";
  className?: string;
}) {
  const [speaking, setSpeaking] = useState(false);
  useEffect(() => () => stopSpeaking(), []);
  const words = typeof text === "string" ? text : pick(lang, text);
  const visible = speaking
    ? lang === "hi" ? "रोकें" : "Stop"
    : label ? pick(lang, label) : lang === "hi" ? "सुनें" : "Listen";
  const IconEl = speaking ? Square : Volume2;

  function toggle() {
    if (speaking) {
      stopSpeaking();
      setSpeaking(false);
      return;
    }
    if (speak(words, lang, { onEnd: () => setSpeaking(false) })) setSpeaking(true);
  }

  if (variant === "icon") {
    return (
      <button
        type="button"
        onClick={toggle}
        aria-label={visible}
        className={cx(
          "grid h-11 w-11 shrink-0 place-items-center rounded-full border border-line bg-white text-brand-700 hover:bg-brand-50",
          speaking && "bg-brand-50 border-brand-300",
          className
        )}
      >
        <IconEl size={20} aria-hidden="true" />
      </button>
    );
  }
  return (
    <button
      type="button"
      onClick={toggle}
      aria-live="polite"
      className={cx(
        "inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-[15px] font-bold transition",
        variant === "pill"
          ? "border border-line-strong bg-white text-brand-800 hover:bg-brand-50"
          : "bg-brand-50 text-brand-800 hover:bg-brand-100",
        speaking && "border-brand-300 bg-brand-50",
        className
      )}
    >
      <IconEl size={18} aria-hidden="true" />
      <span>{visible}</span>
    </button>
  );
}

export function AppBar({
  back,
  title,
  listen,
}: {
  /** href, or a handler, for the back arrow. Leave out on the home screen. */
  back?: string | (() => void);
  /** Screen title shown instead of the brand. */
  title?: Bi;
  /** What Listen reads on this screen. */
  listen?: Bi;
}) {
  const [lang, setLang] = useLang("hi");
  const backLabel = lang === "hi" ? "पीछे" : "Back";
  const backCls =
    "grid h-11 w-11 shrink-0 place-items-center rounded-full text-ink-900 hover:bg-ink-900/5 -ml-1.5";

  return (
    <header className="sticky top-0 z-30 border-b border-line bg-white/95 backdrop-blur supports-[backdrop-filter]:bg-white/85 pt-[env(safe-area-inset-top)]">
      <div className="mx-auto flex h-16 w-full max-w-md items-center gap-2 px-4">
        {back &&
          (typeof back === "string" ? (
            <Link href={back} aria-label={backLabel} className={backCls}>
              <ArrowLeft size={24} aria-hidden="true" />
            </Link>
          ) : (
            <button type="button" onClick={back} aria-label={backLabel} className={backCls}>
              <ArrowLeft size={24} aria-hidden="true" />
            </button>
          ))}
        <div className="min-w-0 flex-1">
          {title ? (
            <h1 className="truncate text-lg font-bold text-ink-900">{pick(lang, title)}</h1>
          ) : (
            <Link href="/" className="inline-flex max-w-full" aria-label={lang === "hi" ? "दवा-कवच होम" : "DavaKavach home"}>
              <Wordmark lang={lang} />
            </Link>
          )}
        </div>
        {listen && <ListenButton text={listen} lang={lang} />}
        <LangToggle lang={lang} onChange={setLang} />
      </div>
    </header>
  );
}

/* ------------------------------------------------------------------ */
/* Layout                                                              */
/* ------------------------------------------------------------------ */

export function Screen({ children }: { children: ReactNode }) {
  return <div className="flex min-h-dvh flex-col bg-surface">{children}</div>;
}

export function Content({
  children,
  bottomBar = false,
  className,
}: {
  children: ReactNode;
  /** Leave room for a fixed BottomBar. */
  bottomBar?: boolean;
  className?: string;
}) {
  return (
    <main
      className={cx(
        "mx-auto w-full max-w-md flex-1 space-y-4 px-4 pt-5",
        bottomBar ? "pb-40" : "pb-10",
        className
      )}
    >
      {children}
    </main>
  );
}

/** The one main action of a screen, pinned above the thumb. */
export function BottomBar({ children }: { children: ReactNode }) {
  return (
    <div className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-white/95 backdrop-blur supports-[backdrop-filter]:bg-white/85">
      <div className="mx-auto w-full max-w-md space-y-2 px-4 pt-3 pb-[calc(env(safe-area-inset-bottom)+0.75rem)]">
        {children}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Controls                                                            */
/* ------------------------------------------------------------------ */

type ButtonVariant = "primary" | "secondary" | "ghost" | "success" | "danger" | "danger-outline";
type ButtonSize = "lg" | "md" | "sm";

const BUTTON_BASE =
  "inline-flex select-none items-center justify-center gap-2 rounded-control text-center font-bold leading-tight transition active:scale-[0.98] disabled:pointer-events-none disabled:opacity-50";
const BUTTON_SIZE: Record<ButtonSize, string> = {
  lg: "min-h-14 px-5 text-lg",
  md: "min-h-12 px-4 text-base",
  sm: "min-h-11 px-3.5 text-[15px]",
};
const BUTTON_VARIANT: Record<ButtonVariant, string> = {
  primary: "bg-brand-700 text-white shadow-card hover:bg-brand-800",
  secondary: "border-2 border-line-strong bg-white text-brand-800 hover:border-brand-300 hover:bg-brand-50",
  ghost: "text-brand-700 hover:bg-brand-50",
  success: "bg-free-700 text-white shadow-card hover:bg-free-800",
  danger: "bg-danger-700 text-white hover:bg-danger-800",
  "danger-outline": "border-2 border-danger-200 bg-white text-danger-700 hover:bg-danger-50",
};

export function buttonClass({
  variant = "primary",
  size = "md",
  full = false,
  className,
}: {
  variant?: ButtonVariant;
  size?: ButtonSize;
  full?: boolean;
  className?: string;
} = {}) {
  return cx(BUTTON_BASE, BUTTON_SIZE[size], BUTTON_VARIANT[variant], full && "w-full", className);
}

type CommonButtonProps = {
  variant?: ButtonVariant;
  size?: ButtonSize;
  full?: boolean;
  icon?: Icon;
  iconRight?: Icon;
  loading?: boolean;
  className?: string;
  children?: ReactNode;
};

export function Button({
  variant,
  size,
  full,
  icon: IconLeft,
  iconRight: IconRight,
  loading,
  className,
  children,
  ...rest
}: CommonButtonProps & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  const iconSize = size === "lg" ? 22 : 20;
  return (
    <button
      type="button"
      {...rest}
      disabled={rest.disabled || loading}
      aria-busy={loading || undefined}
      className={buttonClass({ variant, size, full, className })}
    >
      {loading ? (
        <LoaderCircle size={iconSize} className="animate-spin" aria-hidden="true" />
      ) : (
        IconLeft && <IconLeft size={iconSize} aria-hidden="true" />
      )}
      {children}
      {IconRight && !loading && <IconRight size={iconSize} aria-hidden="true" />}
    </button>
  );
}

export function ButtonLink({
  href,
  external,
  variant,
  size,
  full,
  icon: IconLeft,
  iconRight: IconRight,
  className,
  children,
  ...rest
}: CommonButtonProps & { href: string; external?: boolean } & Omit<
    React.AnchorHTMLAttributes<HTMLAnchorElement>,
    "href"
  >) {
  const iconSize = size === "lg" ? 22 : 20;
  const cls = buttonClass({ variant, size, full, className });
  const inner = (
    <>
      {IconLeft && <IconLeft size={iconSize} aria-hidden="true" />}
      {children}
      {IconRight && <IconRight size={iconSize} aria-hidden="true" />}
    </>
  );
  if (external) {
    return (
      <a href={href} target="_blank" rel="noopener noreferrer" className={cls} {...rest}>
        {inner}
      </a>
    );
  }
  return (
    <Link href={href} className={cls} {...rest}>
      {inner}
    </Link>
  );
}

export function TextField({
  label,
  hint,
  className,
  ...rest
}: { label?: string; hint?: string } & React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label className="block space-y-1.5">
      {label && <span className="block text-[15px] font-semibold text-ink-700">{label}</span>}
      <input
        {...rest}
        className={cx(
          "block min-h-12 w-full rounded-control border-2 border-line-strong bg-white px-3.5 text-[17px] text-ink-900 placeholder:text-ink-500 focus:border-brand-600 focus:outline-none",
          className
        )}
      />
      {hint && <span className="block text-sm text-ink-500">{hint}</span>}
    </label>
  );
}

/* ------------------------------------------------------------------ */
/* Surfaces and status                                                 */
/* ------------------------------------------------------------------ */

const CARD_TONE: Record<Tone, string> = {
  neutral: "border-line bg-card",
  brand: "border-brand-200 bg-brand-50",
  free: "border-free-200 bg-free-50",
  warn: "border-warn-200 bg-warn-50",
  danger: "border-danger-200 bg-danger-50",
};

export function Card({
  tone = "neutral",
  className,
  children,
  as: Tag = "section",
  ...rest
}: {
  tone?: Tone;
  className?: string;
  children: ReactNode;
  as?: "section" | "div" | "article" | "li";
} & React.HTMLAttributes<HTMLElement>) {
  return (
    <Tag
      {...rest}
      className={cx(
        "rounded-card border shadow-card",
        !/(^|\s)p-\d/.test(className ?? "") && "p-4",
        CARD_TONE[tone],
        className
      )}
    >
      {children}
    </Tag>
  );
}

const BADGE_TONE: Record<Tone | "free-solid" | "brand-solid", string> = {
  neutral: "bg-ink-900/[0.06] text-ink-700",
  brand: "bg-brand-100 text-brand-800",
  free: "bg-free-100 text-free-800",
  warn: "bg-warn-100 text-warn-800",
  danger: "bg-danger-100 text-danger-800",
  "free-solid": "bg-free-700 text-white",
  "brand-solid": "bg-brand-700 text-white",
};

export function Badge({
  tone = "neutral",
  icon: IconEl,
  children,
  className,
}: {
  tone?: keyof typeof BADGE_TONE;
  icon?: Icon;
  children: ReactNode;
  className?: string;
}) {
  return (
    <span
      className={cx(
        "inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-0.5 text-sm font-bold",
        BADGE_TONE[tone],
        className
      )}
    >
      {IconEl && <IconEl size={15} aria-hidden="true" />}
      {children}
    </span>
  );
}

const NOTICE_ICON: Record<Tone, Icon> = {
  neutral: Info,
  brand: Info,
  free: CircleCheck,
  warn: TriangleAlert,
  danger: CircleAlert,
};
const NOTICE_TONE: Record<Tone, string> = {
  neutral: "border-line bg-white text-ink-700",
  brand: "border-brand-200 bg-brand-50 text-brand-900",
  free: "border-free-200 bg-free-50 text-free-800",
  warn: "border-warn-200 bg-warn-50 text-warn-800",
  danger: "border-danger-200 bg-danger-50 text-danger-800",
};

/** Inline message with an icon. Danger notices are announced (role=alert). */
export function Notice({
  tone = "brand",
  icon,
  title,
  children,
  action,
  className,
}: {
  tone?: Tone;
  icon?: Icon;
  title?: ReactNode;
  children?: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  const IconEl = icon ?? NOTICE_ICON[tone];
  return (
    <div
      role={tone === "danger" ? "alert" : undefined}
      className={cx("flex gap-3 rounded-2xl border p-3.5 text-[15px] leading-snug", NOTICE_TONE[tone], className)}
    >
      <IconEl size={20} className="mt-0.5 shrink-0" aria-hidden="true" />
      <div className="min-w-0 flex-1 space-y-1">
        {title && <div className="font-bold">{title}</div>}
        {children && <div>{children}</div>}
        {action && <div className="pt-1.5">{action}</div>}
      </div>
    </div>
  );
}

const TILE_TONE: Record<Tone | "inverse", string> = {
  neutral: "bg-ink-900/[0.06] text-ink-700",
  brand: "bg-brand-100 text-brand-700",
  free: "bg-free-100 text-free-700",
  warn: "bg-warn-100 text-warn-800",
  danger: "bg-danger-100 text-danger-700",
  inverse: "bg-white/15 text-white",
};

/** A picture for a label: the icon a low-literacy reader looks for first. */
export function IconTile({
  icon: IconEl,
  tone = "brand",
  size = "md",
  className,
}: {
  icon: Icon;
  tone?: keyof typeof TILE_TONE;
  size?: "sm" | "md" | "lg";
  className?: string;
}) {
  const box = size === "lg" ? "h-16 w-16 rounded-2xl" : size === "md" ? "h-12 w-12 rounded-xl" : "h-10 w-10 rounded-xl";
  const px = size === "lg" ? 32 : size === "md" ? 24 : 20;
  return (
    <span aria-hidden="true" className={cx("grid shrink-0 place-items-center", box, TILE_TONE[tone], className)}>
      <IconEl size={px} strokeWidth={2} />
    </span>
  );
}

export function SectionTitle({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3 px-1">
      <h2 className="text-lg font-bold text-ink-900">{children}</h2>
      {action}
    </div>
  );
}

/** "या / or" separator between the best answer and the next one. */
export function OrDivider({ lang }: { lang: Lang }) {
  return (
    <div className="flex items-center gap-3 text-[15px] font-semibold text-ink-500" aria-hidden="true">
      <span className="h-px flex-1 bg-line" />
      {lang === "hi" ? "या" : "or"}
      <span className="h-px flex-1 bg-line" />
    </div>
  );
}

export function Spinner({ size = 20, className }: { size?: number; className?: string }) {
  return <LoaderCircle size={size} className={cx("animate-spin", className)} aria-hidden="true" />;
}

/** ₹ amount with tabular digits. */
export function Rupees({ value, className }: { value: number | string; className?: string }) {
  return <span className={cx("tabular whitespace-nowrap", className)}>₹{value}</span>;
}
