"use client";

export type StepState = "pending" | "in_progress" | "done" | "failed" | "skipped";

export interface ProgressStepItem {
  id: string;
  label: string;
  detail?: string | null;
  status: StepState;
}

/**
 * Antigravity-style live step-by-step checklist for patient request tracking
 * (used during prescription scanning, voice/text matching, and 4-store hold cascades).
 */
export default function RequestProgressChecklist({
  title,
  steps,
}: {
  title: string;
  steps: ProgressStepItem[];
}) {
  return (
    <div className="rounded-2xl bg-slate-50 border border-slate-200 p-3.5 space-y-2.5">
      <div className="text-xs font-bold text-slate-800">{title}</div>
      <ol className="space-y-2">
        {steps.map((step) => {
          const icon =
            step.status === "done" ? (
              <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-emerald-600 text-white text-[11px] font-bold">
                ✓
              </span>
            ) : step.status === "in_progress" ? (
              <span className="relative flex h-5 w-5 shrink-0 items-center justify-center">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-teal-400 opacity-60" />
                <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-teal-700" />
              </span>
            ) : step.status === "failed" ? (
              <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-rose-100 text-rose-700 border border-rose-300 text-[11px] font-bold">
                ✕
              </span>
            ) : step.status === "skipped" ? (
              <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-slate-200 text-slate-500 text-[11px] font-bold">
                –
              </span>
            ) : (
              <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2 border-slate-300 bg-white" />
            );

          const textColor =
            step.status === "done"
              ? "text-emerald-900 font-medium"
              : step.status === "in_progress"
              ? "text-teal-950 font-bold"
              : step.status === "failed"
              ? "text-rose-800"
              : "text-slate-500";

          return (
            <li key={step.id} className="flex items-start gap-2.5 text-xs">
              {icon}
              <div className="min-w-0 flex-1 pt-0.5">
                <div className={`leading-snug ${textColor}`}>{step.label}</div>
                {step.detail && (
                  <div className="text-[11px] text-slate-500 mt-0.5">
                    {step.detail}
                  </div>
                )}
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
