export type PharmacyOffer = { place_id: string; codes: number[]; metres: number };
export type PickupAssignment = { place_id: string; codes: number[] };

// The search contacts at most fifteen pharmacies. Enumerate combinations of up to
// three stops so overlap never forces a needless visit or leaves a fillable line out.
export function choosePickupPlan(
  offers: PharmacyOffer[],
  remaining: number[],
  existingStops: string[],
  limit: number,
): PickupAssignment[] {
  const coveredAlready = new Set(existingStops);
  const wanted = new Set(remaining);
  const candidates = offers
    .map((offer) => ({ ...offer, codes: offer.codes.filter((code) => wanted.has(code)) }))
    .filter((offer) => offer.codes.length)
    .sort((a, b) => a.metres - b.metres || a.place_id.localeCompare(b.place_id));
  let best: PickupAssignment[] = [];
  let bestCoverage = 0;
  let bestStops = Infinity;
  let bestDistance = Infinity;

  function consider(start: number, plan: PickupAssignment[], covered: Set<number>, stops: number, distance: number) {
    if (covered.size > bestCoverage || (covered.size === bestCoverage &&
        (stops < bestStops || (stops === bestStops && distance < bestDistance)))) {
      best = plan;
      bestCoverage = covered.size;
      bestStops = stops;
      bestDistance = distance;
    }
    if (covered.size === wanted.size) return;

    for (let index = start; index < candidates.length; index++) {
      const candidate = candidates[index];
      const newStop = !coveredAlready.has(candidate.place_id);
      const nextStops = stops + Number(newStop);
      if (nextStops > limit) continue;
      const codes = candidate.codes.filter((code) => !covered.has(code));
      if (!codes.length) continue;
      consider(index + 1, [...plan, { place_id: candidate.place_id, codes }], new Set([...covered, ...codes]),
        nextStops, distance + (newStop ? candidate.metres : 0));
    }
  }

  consider(0, [], new Set(), coveredAlready.size, 0);
  return best;
}
