import type { LineResult, SchemeCard } from "@/lib/levels";

export interface PlanESanjeevani {
  show: boolean;
  title_en: string;
  title_hi: string;
  summary_en: string;
  summary_hi: string;
  url: string;
}

export interface PlanSessionPayload {
  read_id: string;
  source: "scan" | "voice";
  lines: LineResult[];
  schemes: SchemeCard[];
  esanjeevani: PlanESanjeevani | null;
  savedAt: number;
}

const PLAN_STORAGE_KEY = "dk_plan_payload";

export function savePlanSession(payload: PlanSessionPayload): void {
  if (typeof window === "undefined") return;
  try {
    const raw = JSON.stringify(payload);
    window.sessionStorage.setItem(PLAN_STORAGE_KEY, raw);
    // Also keep the last plan on this phone so it opens later without internet.
    window.localStorage.setItem(PLAN_STORAGE_KEY, raw);
  } catch {
    // ignore storage quota errors
  }
}

export function loadPlanSession(): PlanSessionPayload | null {
  if (typeof window === "undefined") return null;
  try {
    const raw =
      window.sessionStorage.getItem(PLAN_STORAGE_KEY) ??
      window.localStorage.getItem(PLAN_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PlanSessionPayload;
    if (!parsed || !Array.isArray(parsed.lines)) return null;
    return parsed;
  } catch {
    return null;
  }
}

/** Cache /plan (page + its scripts and fonts) so the last plan opens offline. */
export function registerPlanOffline(): void {
  if (typeof window === "undefined" || !("serviceWorker" in navigator)) return;
  // Scope /plan only: the store's push worker keeps its own "/" scope.
  navigator.serviceWorker.register("/plan-sw.js", { scope: "/plan" }).catch(() => {});
}
