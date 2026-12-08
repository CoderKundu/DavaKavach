"use client";

import { Check, LoaderCircle, Minus, X } from "lucide-react";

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
    <div className="rounded-card border border-line bg-white p-4 shadow-card" aria-live="polite">
      <div className="mb-3 text-[15px] font-bold text-ink-900">{title}</div>
      <ol className="space-y-3">
        {steps.map((step) => {
          const icon =
            step.status === "done" ? (
              <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-free-700 text-white">
                <Check size={16} strokeWidth={3} aria-hidden="true" />
              </span>
            ) : step.status === "in_progress" ? (
              <span className="relative grid h-7 w-7 shrink-0 place-items-center">
                <span className="absolute inset-0 animate-ping rounded-full bg-brand-200 opacity-70" />
                <span className="relative grid h-7 w-7 place-items-center rounded-full bg-brand-700 text-white">
                  <LoaderCircle size={16} className="animate-spin" aria-hidden="true" />
                </span>
              </span>
            ) : step.status === "failed" ? (
              <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-danger-100 text-danger-700">
                <X size={16} strokeWidth={3} aria-hidden="true" />
              </span>
            ) : step.status === "skipped" ? (
              <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-ink-900/[0.06] text-ink-500">
                <Minus size={16} strokeWidth={3} aria-hidden="true" />
              </span>
            ) : (
              <span className="h-7 w-7 shrink-0 rounded-full border-2 border-line-strong bg-white" />
            );

          const textColor =
            step.status === "done"
              ? "text-ink-700"
              : step.status === "in_progress"
              ? "text-ink-900 font-bold"
              : step.status === "failed"
              ? "text-danger-800 font-semibold"
              : "text-ink-500";

          return (
            <li key={step.id} className="flex items-start gap-3 text-[15px]">
              {icon}
              <div className="min-w-0 flex-1 pt-0.5">
                <div className={`leading-snug ${textColor}`}>
                  {step.label}
                  <span className="sr-only">
                    {" "}
                    ({step.status === "done" ? "done" : step.status === "in_progress" ? "in progress" : step.status})
                  </span>
                </div>
                {step.detail && <div className="mt-0.5 text-sm text-ink-500">{step.detail}</div>}
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
