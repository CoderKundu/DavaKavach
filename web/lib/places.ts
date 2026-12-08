import { getSql } from "./db";

export interface GeoOrigin {
  lat: number;
  lon: number;
  accuracy_m?: number | null;
}

export interface NearbyGovtFacility {
  place_id: number;
  name: string;
  facility_level: string;
  distance_km: number;
  distance_approx: boolean;
  address: string | null;
  district: string | null;
  pincode: string | null;
  directions_url: string;
  free_for: string[];
  free_kind: Record<string, "exact" | "salt_only_hint">;
  holds: false;
}

export interface NearbyKendra {
  place_id: number;
  code: string | null;
  name: string;
  distance_km: number;
  distance_approx: boolean;
  exact_location: boolean;
  address: string | null;
  district: string | null;
  pincode: string | null;
  phone: string | null;
  directions_url: string;
  accepts_holds: boolean;
  is_demo: boolean;
  stock: Record<
    string,
    {
      in_stock: boolean;
      answered_at: string;
    }
  >;
}

export interface NearbyResult {
  origin_kind: "gps" | "pincode" | "fallback_lucknow";
  origin_label: string;
  radius_used_km: number;
  govt: NearbyGovtFacility[];
  ja_kendra: NearbyKendra[];
  db_ms: number;
}

// Default fallback: IIIT Lucknow campus (Chak Ganjaria, Lucknow 226002)
export const LUCKNOW_FALLBACK_ORIGIN: GeoOrigin = {
  lat: 26.7996,
  lon: 81.0215,
};

function expandFacilityLevels(levels: string[]): string[] {
  const out = new Set<string>();
  for (const lv of levels) {
    out.add(lv.toUpperCase());
  }
  return Array.from(out);
}

/**
 * Resolves GPS coordinates, a 6-digit UP pincode, or falls back to Lucknow.
 */
export async function resolveOrigin(params: {
  origin?: GeoOrigin | null;
  pincode?: string | null;
}): Promise<
  | {
      ok: true;
      lat: number;
      lon: number;
      origin_kind: "gps" | "pincode" | "fallback_lucknow";
      origin_label: string;
      distance_approx: boolean;
    }
  | { ok: false; reason: "pincode_not_found" }
> {
  if (
    params.origin &&
    Number.isFinite(params.origin.lat) &&
    Number.isFinite(params.origin.lon)
  ) {
    return {
      ok: true,
      lat: params.origin.lat,
      lon: params.origin.lon,
      origin_kind: "gps",
      origin_label: "Current GPS location",
      distance_approx: false,
    };
  }

  const cleanPin = (params.pincode || "").replace(/\D/g, "");
  if (cleanPin.length === 6) {
    const sql = getSql();
    const rows = (await sql`
      SELECT pincode, district,
             ST_Y(location::geometry) AS lat,
             ST_X(location::geometry) AS lon
      FROM pincodes
      WHERE pincode = ${cleanPin}
      LIMIT 1
    `) as Array<{ pincode: string; district: string | null; lat: number; lon: number }>;

    if (!rows[0] || rows[0].lat == null || rows[0].lon == null) {
      return { ok: false, reason: "pincode_not_found" };
    }

    return {
      ok: true,
      lat: Number(rows[0].lat),
      lon: Number(rows[0].lon),
      origin_kind: "pincode",
      origin_label: rows[0].district
        ? `${rows[0].district} (${rows[0].pincode})`
        : `Pincode ${rows[0].pincode}`,
      distance_approx: true,
    };
  }

  return {
    ok: true,
    lat: LUCKNOW_FALLBACK_ORIGIN.lat,
    lon: LUCKNOW_FALLBACK_ORIGIN.lon,
    origin_kind: "fallback_lucknow",
    origin_label: "Lucknow (226002 default)",
    distance_approx: true,
  };
}

const EXACT_LOCATION_SOURCES = [
  "google_places",
  "store_pin",
  "team_pin",
  "osm",
  "health_directory",
] as const;

const DIRECT_COORD_SOURCES = new Set([
  "health_directory",
  "store_pin",
  "team_pin",
  "osm",
]);

function isExactLocationSource(source: string | null | undefined): boolean {
  return Boolean(
    source &&
      (EXACT_LOCATION_SOURCES as readonly string[]).includes(source)
  );
}

/**
 * Mirrors davakavach-db/sql/006_locations.sql (`place_directions` view) in JS
 * so PostGIS queries never need to self-join `places` through the view.
 */
function buildDirectionsUrl(row: {
  type: "ja_kendra" | "govt";
  name: string;
  address: string | null;
  district: string | null;
  pincode: string | null;
  location_source: string | null;
  google_place_id: string | null;
  lat: number | null;
  lon: number | null;
}): string {
  if (row.google_place_id) {
    const cleanName = row.name
      .replace(/&/g, "and")
      .replace(/#/g, "")
      .replace(/ /g, "+");
    return `https://www.google.com/maps/search/?api=1&query=${cleanName}&query_place_id=${row.google_place_id}`;
  }
  if (
    row.location_source &&
    DIRECT_COORD_SOURCES.has(row.location_source) &&
    row.lat != null &&
    row.lon != null &&
    Number.isFinite(row.lat) &&
    Number.isFinite(row.lon)
  ) {
    return `https://www.google.com/maps/search/?api=1&query=${row.lat.toFixed(6)}%2C${row.lon.toFixed(6)}`;
  }
  const cleanAddr = (row.address || "")
    .replace(/^\s*(dhq|chc|phc)\s*,?\s*/i, "")
    .trim();
  const parts = [
    row.type === "ja_kendra" ? "Jan Aushadhi Kendra" : row.name || "",
    cleanAddr,
    `${row.district || ""}, Uttar Pradesh ${row.pincode || ""}`.trim(),
  ].filter(Boolean);
  const q = parts
    .join(", ")
    .replace(/(,\s*)+/g, ", ")
    .replace(/^[\s,]+|[\s,]+$/g, "")
    .replace(/\s+/g, " ")
    .replace(/&/g, "and")
    .replace(/#/g, "")
    .replace(/ /g, "+");
  return `https://www.google.com/maps/search/?api=1&query=${q}`;
}

interface RawKendraDbRow {
  id: string;
  code: string | null;
  name: string;
  address: string | null;
  district: string | null;
  pincode: string | null;
  phone: string | null;
  accepts_holds: boolean;
  is_demo: boolean;
  location_source: string | null;
  google_place_id: string | null;
  lat: number | null;
  lon: number | null;
  dist_m: number;
}

interface RawKendraRow {
  id: string;
  code: string | null;
  name: string;
  address: string | null;
  district: string | null;
  pincode: string | null;
  phone: string | null;
  accepts_holds: boolean;
  is_demo: boolean;
  exact_location: boolean;
  directions_url: string;
  dist_m: number;
}

interface RawGovtDbRow {
  id: string;
  name: string;
  facility_level: string;
  address: string | null;
  district: string | null;
  pincode: string | null;
  location_source: string | null;
  google_place_id: string | null;
  lat: number | null;
  lon: number | null;
  dist_m: number;
}

interface RawGovtRow {
  id: string;
  name: string;
  facility_level: string;
  address: string | null;
  district: string | null;
  pincode: string | null;
  exact_location: boolean;
  directions_url: string;
  dist_m: number;
}

function hydrateKendraRows(rows: RawKendraDbRow[]): RawKendraRow[] {
  return rows.map((r) => ({
    id: r.id,
    code: r.code,
    name: r.name,
    address: r.address,
    district: r.district,
    pincode: r.pincode,
    phone: r.phone,
    accepts_holds: r.accepts_holds,
    is_demo: r.is_demo,
    exact_location: isExactLocationSource(r.location_source),
    directions_url: buildDirectionsUrl({
      type: "ja_kendra",
      name: r.name,
      address: r.address,
      district: r.district,
      pincode: r.pincode,
      location_source: r.location_source,
      google_place_id: r.google_place_id,
      lat: r.lat != null ? Number(r.lat) : null,
      lon: r.lon != null ? Number(r.lon) : null,
    }),
    dist_m: r.dist_m,
  }));
}

function hydrateGovtRows(rows: RawGovtDbRow[]): RawGovtRow[] {
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    facility_level: r.facility_level,
    address: r.address,
    district: r.district,
    pincode: r.pincode,
    exact_location: isExactLocationSource(r.location_source),
    directions_url: buildDirectionsUrl({
      type: "govt",
      name: r.name,
      address: r.address,
      district: r.district,
      pincode: r.pincode,
      location_source: r.location_source,
      google_place_id: r.google_place_id,
      lat: r.lat != null ? Number(r.lat) : null,
      lon: r.lon != null ? Number(r.lon) : null,
    }),
    dist_m: r.dist_m,
  }));
}

async function queryKendras(params: {
  lat: number;
  lon: number;
  radiusM: number;
  exactOnly: boolean;
  limit: number;
  excludePlaceIds?: number[];
}): Promise<RawKendraRow[]> {
  const sql = getSql();
  const exclude = params.excludePlaceIds || [];

  if (params.exactOnly) {
    if (exclude.length > 0) {
      const rows = (await sql`
        SELECT p.id::text AS id, p.code, p.name, p.address, p.district, p.pincode, p.phone,
               p.accepts_holds, p.is_demo, p.location_source, p.google_place_id,
               ST_Y(p.location::geometry) AS lat, ST_X(p.location::geometry) AS lon,
               ST_Distance(p.location, ST_SetSRID(ST_MakePoint(${params.lon}, ${params.lat}), 4326)::geography) AS dist_m
        FROM places p
        WHERE p.type = 'ja_kendra'
          AND p.location_source IN ('google_places','store_pin','team_pin','osm','health_directory')
          AND p.id <> ALL(${exclude}::bigint[])
          AND ST_DWithin(p.location, ST_SetSRID(ST_MakePoint(${params.lon}, ${params.lat}), 4326)::geography, ${params.radiusM})
        ORDER BY p.location <-> ST_SetSRID(ST_MakePoint(${params.lon}, ${params.lat}), 4326)::geography
        LIMIT ${params.limit}
      `) as RawKendraDbRow[];
      return hydrateKendraRows(rows);
    }
    const rows = (await sql`
      SELECT p.id::text AS id, p.code, p.name, p.address, p.district, p.pincode, p.phone,
             p.accepts_holds, p.is_demo, p.location_source, p.google_place_id,
             ST_Y(p.location::geometry) AS lat, ST_X(p.location::geometry) AS lon,
             ST_Distance(p.location, ST_SetSRID(ST_MakePoint(${params.lon}, ${params.lat}), 4326)::geography) AS dist_m
      FROM places p
      WHERE p.type = 'ja_kendra'
        AND p.location_source IN ('google_places','store_pin','team_pin','osm','health_directory')
        AND ST_DWithin(p.location, ST_SetSRID(ST_MakePoint(${params.lon}, ${params.lat}), 4326)::geography, ${params.radiusM})
      ORDER BY p.location <-> ST_SetSRID(ST_MakePoint(${params.lon}, ${params.lat}), 4326)::geography
      LIMIT ${params.limit}
    `) as RawKendraDbRow[];
    return hydrateKendraRows(rows);
  }

  if (exclude.length > 0) {
    const rows = (await sql`
      SELECT p.id::text AS id, p.code, p.name, p.address, p.district, p.pincode, p.phone,
             p.accepts_holds, p.is_demo, p.location_source, p.google_place_id,
             ST_Y(p.location::geometry) AS lat, ST_X(p.location::geometry) AS lon,
             ST_Distance(p.location, ST_SetSRID(ST_MakePoint(${params.lon}, ${params.lat}), 4326)::geography) AS dist_m
      FROM places p
      WHERE p.type = 'ja_kendra'
        AND p.id <> ALL(${exclude}::bigint[])
        AND ST_DWithin(p.location, ST_SetSRID(ST_MakePoint(${params.lon}, ${params.lat}), 4326)::geography, ${params.radiusM})
      ORDER BY (p.location_source IN ('google_places','store_pin','team_pin','osm','health_directory')) DESC,
               p.location <-> ST_SetSRID(ST_MakePoint(${params.lon}, ${params.lat}), 4326)::geography
      LIMIT ${params.limit}
    `) as RawKendraDbRow[];
    return hydrateKendraRows(rows);
  }

  const rows = (await sql`
    SELECT p.id::text AS id, p.code, p.name, p.address, p.district, p.pincode, p.phone,
           p.accepts_holds, p.is_demo, p.location_source, p.google_place_id,
           ST_Y(p.location::geometry) AS lat, ST_X(p.location::geometry) AS lon,
           ST_Distance(p.location, ST_SetSRID(ST_MakePoint(${params.lon}, ${params.lat}), 4326)::geography) AS dist_m
    FROM places p
    WHERE p.type = 'ja_kendra'
      AND ST_DWithin(p.location, ST_SetSRID(ST_MakePoint(${params.lon}, ${params.lat}), 4326)::geography, ${params.radiusM})
    ORDER BY (p.location_source IN ('google_places','store_pin','team_pin','osm','health_directory')) DESC,
             p.location <-> ST_SetSRID(ST_MakePoint(${params.lon}, ${params.lat}), 4326)::geography
    LIMIT ${params.limit}
  `) as RawKendraDbRow[];
  return hydrateKendraRows(rows);
}

async function queryGovtFacilities(params: {
  lat: number;
  lon: number;
  radiusM: number;
  levels: string[];
  limit: number;
}): Promise<RawGovtRow[]> {
  const sql = getSql();
  // Prioritize real hospitals (DH / CHC / PHC) over village Sub-Centres (SHC),
  // because NHM SHC coordinates are often village-level approximate pins and
  // SHCs carry far fewer EDL medicines than PHCs/CHCs/DHs.
  const majorLevels = params.levels.filter((lv) => lv !== "SHC");

  if (majorLevels.length > 0) {
    const majorRows = (await sql`
      SELECT p.id::text AS id, p.name, p.facility_level, p.address, p.district, p.pincode,
             p.location_source, p.google_place_id,
             ST_Y(p.location::geometry) AS lat, ST_X(p.location::geometry) AS lon,
             ST_Distance(p.location, ST_SetSRID(ST_MakePoint(${params.lon}, ${params.lat}), 4326)::geography) AS dist_m
      FROM places p
      WHERE p.type = 'govt'
        AND p.facility_level = ANY(${majorLevels}::text[])
        AND ST_DWithin(p.location, ST_SetSRID(ST_MakePoint(${params.lon}, ${params.lat}), 4326)::geography, ${params.radiusM})
      ORDER BY p.location <-> ST_SetSRID(ST_MakePoint(${params.lon}, ${params.lat}), 4326)::geography
      LIMIT ${params.limit}
    `) as RawGovtDbRow[];
    if (majorRows.length > 0) return hydrateGovtRows(majorRows);
  }

  if (params.levels.length > 0) {
    const rows = (await sql`
      SELECT p.id::text AS id, p.name, p.facility_level, p.address, p.district, p.pincode,
             p.location_source, p.google_place_id,
             ST_Y(p.location::geometry) AS lat, ST_X(p.location::geometry) AS lon,
             ST_Distance(p.location, ST_SetSRID(ST_MakePoint(${params.lon}, ${params.lat}), 4326)::geography) AS dist_m
      FROM places p
      WHERE p.type = 'govt'
        AND p.facility_level = ANY(${params.levels}::text[])
        AND ST_DWithin(p.location, ST_SetSRID(ST_MakePoint(${params.lon}, ${params.lat}), 4326)::geography, ${params.radiusM})
      ORDER BY p.location <-> ST_SetSRID(ST_MakePoint(${params.lon}, ${params.lat}), 4326)::geography
      LIMIT ${params.limit}
    `) as RawGovtDbRow[];
    return hydrateGovtRows(rows);
  }

  const rows = (await sql`
    SELECT p.id::text AS id, p.name, p.facility_level, p.address, p.district, p.pincode,
           p.location_source, p.google_place_id,
           ST_Y(p.location::geometry) AS lat, ST_X(p.location::geometry) AS lon,
           ST_Distance(p.location, ST_SetSRID(ST_MakePoint(${params.lon}, ${params.lat}), 4326)::geography) AS dist_m
    FROM places p
    WHERE p.type = 'govt'
      AND p.facility_level IN ('DH', 'CHC', 'PHC')
      AND ST_DWithin(p.location, ST_SetSRID(ST_MakePoint(${params.lon}, ${params.lat}), 4326)::geography, ${params.radiusM})
    ORDER BY p.location <-> ST_SetSRID(ST_MakePoint(${params.lon}, ${params.lat}), 4326)::geography
    LIMIT ${params.limit}
  `) as RawGovtDbRow[];
  return hydrateGovtRows(rows);
}

/**
 * Main PostGIS nearby search for both Jan Aushadhi Kendras (L2) and UP Govt Facilities (L1).
 * Auto-widens radius once (10 km -> 25 km) if fewer than 3 matches are found.
 */
export async function findNearbyPlaces(params: {
  origin?: GeoOrigin | null;
  pincode?: string | null;
  saltKeys?: string[];
  need?: Array<"govt" | "ja_kendra">;
  radiusKm?: number;
  limit?: number;
  excludePlaceIds?: number[];
}): Promise<
  | { ok: true; data: NearbyResult }
  | { ok: false; reason: "pincode_not_found" }
> {
  const t0 = performance.now();
  const resolved = await resolveOrigin({
    origin: params.origin,
    pincode: params.pincode,
  });
  if (!resolved.ok) return resolved;

  const { lat, lon, origin_kind, origin_label, distance_approx } = resolved;
  const need = params.need && params.need.length > 0 ? params.need : ["govt", "ja_kendra"];
  const saltKeys = (params.saltKeys || []).filter(Boolean).slice(0, 10);
  const baseRadiusKm = Math.min(50, Math.max(2, params.radiusKm || 10));
  const widenedRadiusKm = baseRadiusKm < 25 ? 25 : 50;
  const limit = Math.min(12, Math.max(1, params.limit || 6));
  const demoExactOnly = process.env.DEMO_MODE === "1";

  const sql = getSql();
  let radiusUsedKm = baseRadiusKm;

  // 1) Resolve L1 free_at_levels for requested salt_keys (if govt requested)
  const saltExactLevels = new Map<string, Set<string>>();
  const saltHintLevels = new Map<string, Set<string>>();
  const allRelevantLevels = new Set<string>();

  if (need.includes("govt") && saltKeys.length > 0) {
    const optRows = (await sql`
      SELECT salt_key, free_at_levels, free_at_levels_salt_only
      FROM medicine_options
      WHERE salt_key = ANY(${saltKeys}::text[])
    `) as Array<{
      salt_key: string;
      free_at_levels: string[] | null;
      free_at_levels_salt_only: string[] | null;
    }>;

    for (const r of optRows) {
      const exact = expandFacilityLevels(r.free_at_levels || []);
      const hint = expandFacilityLevels(r.free_at_levels_salt_only || []);
      if (exact.length > 0) {
        saltExactLevels.set(r.salt_key, new Set(exact));
        exact.forEach((lv) => allRelevantLevels.add(lv));
      }
      if (hint.length > 0) {
        saltHintLevels.set(r.salt_key, new Set(hint));
        hint.forEach((lv) => allRelevantLevels.add(lv));
      }
    }
  }

  // 2) Query Jan Aushadhi Kendras (exact_location first, auto-widen if < 3)
  let kendraRows: RawKendraRow[] = [];
  if (need.includes("ja_kendra")) {
    kendraRows = await queryKendras({
      lat,
      lon,
      radiusM: baseRadiusKm * 1000,
      exactOnly: true,
      limit,
      excludePlaceIds: params.excludePlaceIds,
    });

    if (kendraRows.length < 3) {
      const widened = await queryKendras({
        lat,
        lon,
        radiusM: widenedRadiusKm * 1000,
        exactOnly: true,
        limit,
        excludePlaceIds: params.excludePlaceIds,
      });
      if (widened.length > kendraRows.length) {
        kendraRows = widened;
        radiusUsedKm = widenedRadiusKm;
      }
    }

    // If still < 3 and not strictly DEMO_MODE=1, allow non-exact Kendras too
    if (kendraRows.length < 3 && !demoExactOnly) {
      const approx = await queryKendras({
        lat,
        lon,
        radiusM: widenedRadiusKm * 1000,
        exactOnly: false,
        limit,
        excludePlaceIds: params.excludePlaceIds,
      });
      if (approx.length > kendraRows.length) {
        kendraRows = approx;
        radiusUsedKm = widenedRadiusKm;
      }
    }
  }

  // 3) Query valid stock_answers for returned Kendras + requested salt_keys
  const stockByPlace = new Map<
    number,
    Record<string, { in_stock: boolean; answered_at: string }>
  >();

  if (kendraRows.length > 0 && saltKeys.length > 0) {
    const placeIds = kendraRows.map((r) => Number(r.id));
    const stockRows = (await sql`
      SELECT place_id::text AS place_id, salt_key, in_stock, answered_at
      FROM stock_answers
      WHERE place_id = ANY(${placeIds}::bigint[])
        AND salt_key = ANY(${saltKeys}::text[])
        AND expires_at > now()
    `) as Array<{
      place_id: string;
      salt_key: string;
      in_stock: boolean;
      answered_at: string;
    }>;

    for (const s of stockRows) {
      const pid = Number(s.place_id);
      if (!stockByPlace.has(pid)) stockByPlace.set(pid, {});
      stockByPlace.get(pid)![s.salt_key] = {
        in_stock: s.in_stock,
        answered_at: new Date(s.answered_at).toISOString(),
      };
    }
  }

  const ja_kendra: NearbyKendra[] = kendraRows.map((r) => {
    const pid = Number(r.id);
    return {
      place_id: pid,
      code: r.code,
      name: r.name,
      distance_km: Math.round((Number(r.dist_m) / 1000) * 100) / 100,
      distance_approx: distance_approx || !r.exact_location,
      exact_location: r.exact_location,
      address: r.address,
      district: r.district,
      pincode: r.pincode,
      phone: r.phone,
      directions_url: r.directions_url,
      accepts_holds: Boolean(r.accepts_holds),
      is_demo: Boolean(r.is_demo),
      stock: stockByPlace.get(pid) || {},
    };
  });

  // 4) Query UP Govt Facilities (L1 read-only, filtered to matching facility levels)
  let govtRows: RawGovtRow[] = [];
  if (need.includes("govt")) {
    const levelsArr = Array.from(allRelevantLevels);
    // If saltKeys were given and NONE of them are free at any govt level, skip govt query
    if (saltKeys.length === 0 || levelsArr.length > 0) {
      govtRows = await queryGovtFacilities({
        lat,
        lon,
        radiusM: baseRadiusKm * 1000,
        levels: levelsArr,
        limit,
      });

      if (govtRows.length < 3) {
        const widened = await queryGovtFacilities({
          lat,
          lon,
          radiusM: widenedRadiusKm * 1000,
          levels: levelsArr,
          limit,
        });
        if (widened.length > govtRows.length) {
          govtRows = widened;
          radiusUsedKm = widenedRadiusKm;
        }
      }
    }
  }

  const govt: NearbyGovtFacility[] = govtRows.map((r) => {
    const lv = (r.facility_level || "").toUpperCase();
    const free_for: string[] = [];
    const free_kind: Record<string, "exact" | "salt_only_hint"> = {};

    for (const sk of saltKeys) {
      if (saltExactLevels.get(sk)?.has(lv)) {
        free_for.push(sk);
        free_kind[sk] = "exact";
      } else if (saltHintLevels.get(sk)?.has(lv)) {
        free_for.push(sk);
        free_kind[sk] = "salt_only_hint";
      }
    }

    return {
      place_id: Number(r.id),
      name: r.name,
      facility_level: r.facility_level,
      distance_km: Math.round((Number(r.dist_m) / 1000) * 100) / 100,
      distance_approx: distance_approx || !r.exact_location,
      address: r.address,
      district: r.district,
      pincode: r.pincode,
      directions_url: r.directions_url,
      free_for,
      free_kind,
      holds: false,
    };
  });

  return {
    ok: true,
    data: {
      origin_kind,
      origin_label,
      radius_used_km: radiusUsedKm,
      govt,
      ja_kendra,
      db_ms: Math.round(performance.now() - t0),
    },
  };
}
