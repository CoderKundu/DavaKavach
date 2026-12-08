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
    window.sessionStorage.setItem(PLAN_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // ignore storage quota errors
  }
}

export function loadPlanSession(): PlanSessionPayload | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(PLAN_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PlanSessionPayload;
    if (!parsed || !Array.isArray(parsed.lines)) return null;
    return parsed;
  } catch {
    return null;
  }
}
