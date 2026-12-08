export type PharmacyOffer = { place_id: string; codes: number[]; metres: number };
export type PickupAssignment = { place_id: string; codes: number[] };

type Plan = { assignments: PickupAssignment[]; lines: number; newStops: number; metres: number };

function betterPlan(candidate: Plan, current: Plan) {
  return candidate.lines > current.lines || (candidate.lines === current.lines && (
    candidate.newStops < current.newStops || (candidate.newStops === current.newStops && candidate.metres < current.metres)
  ));
}

export function choosePickupPlan(
  offers: PharmacyOffer[], remaining: number[], existingStops: string[], preferLargestPharmacy: boolean,
): PickupAssignment[] {
  const wanted = new Set(remaining);
  const existing = new Set(existingStops);
  const candidates = offers
    .map((offer) => ({ ...offer, codes: offer.codes.filter((code) => wanted.has(code)) }))
    .filter((offer) => offer.codes.length)
    .sort((a, b) => b.codes.length - a.codes.length || Number(existing.has(b.place_id)) - Number(existing.has(a.place_id)) ||
      a.metres - b.metres || a.place_id.localeCompare(b.place_id));
  const primary = preferLargestPharmacy ? candidates.shift() : undefined;
  const gaps = remaining.filter((code) => !primary?.codes.includes(code));
  const codeBits = new Map(gaps.map((code, index) => [code, 1 << index]));

  // Keep the best plan for each subset of the at most five prescription lines.
  // The number of subsets stays small even when the wave contacts many stores.
  let best: Plan = { assignments: [], lines: 0, newStops: 0, metres: 0 };
  const plans = new Map([[0, best]]);
  for (const offer of candidates) {
    for (const [covered, plan] of [...plans]) {
      let added = 0;
      const codes = offer.codes.filter((code) => {
        const bit = codeBits.get(code);
        if (!bit || ((covered | added) & bit)) return false;
        added |= bit;
        return true;
      });
      if (!added) continue;
      const newStop = !existing.has(offer.place_id);
      const next: Plan = {
        assignments: [...plan.assignments, { place_id: offer.place_id, codes }],
        lines: plan.lines + codes.length,
        newStops: plan.newStops + Number(newStop),
        metres: plan.metres + (newStop ? offer.metres : 0),
      };
      const coverage = covered | added;
      const current = plans.get(coverage);
      if (!current || betterPlan(next, current)) plans.set(coverage, next);
      if (betterPlan(next, best)) best = next;
    }
  }

  return primary ? [{ place_id: primary.place_id, codes: primary.codes }, ...best.assignments] : best.assignments;
}
