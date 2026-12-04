/**
 * Posted speed limits from OpenStreetMap `maxspeed` tags along a route.
 *
 * The routing engine only carries a limit on some maneuvers, so most roads had
 * none and the speed sign / CarPlay speed badge could not flag speeding. One
 * Overpass query per route fetches the tagged ways in a narrow corridor; they
 * are turned into a profile (a limit every PROFILE_STEP_METERS along the
 * route) so the lookup on each GPS fix is a single array read.
 */

/** Spacing of the corridor samples sent to Overpass. */
export const QUERY_SAMPLE_SPACING_METERS = 100;
/** Corridor half-width of the query. */
export const QUERY_RADIUS_METERS = 25;
/** Spacing of the limit profile along the route. */
export const PROFILE_STEP_METERS = 25;
/** A way counts for a route position only within this distance… */
export const MATCH_DISTANCE_METERS = 15;
/** …and when it runs along the route (not across it) within this angle. */
export const MATCH_MAX_ANGLE_DEG = 30;

export interface RoadLimitWay {
  maxspeedKmh: number;
  /** [lng, lat] vertices. */
  coords: Array<[number, number]>;
}

/** Limit (km/h, NaN when unknown) every PROFILE_STEP_METERS from the route start. */
export type RoadLimitProfile = Float32Array;

/** Implicit limits written as `CC:type` (France, Belgium, Switzerland, Germany). */
const SYMBOLIC_LIMITS: Record<string, number> = {
  'FR:urban': 50,
  'FR:rural': 80,
  'FR:motorway': 130,
  'FR:zone30': 30,
  'BE:urban': 50,
  'BE:motorway': 120,
  'CH:urban': 50,
  'CH:rural': 80,
  'CH:motorway': 120,
  'DE:urban': 50,
  'DE:rural': 100,
};

/** `maxspeed` value → km/h, or null for unknown / non-numeric ("none", "walk"). */
export function parseRoadMaxspeedKmh(raw: string | undefined): number | null {
  if (!raw) return null;
  const symbolic = SYMBOLIC_LIMITS[raw.trim()];
  if (symbolic) return symbolic;
  const match = /^\s*(\d+(?:\.\d+)?)\s*(mph|km\/h|kmh)?\s*$/i.exec(raw);
  if (!match) return null;
  const value = Number(match[1]);
  if (!Number.isFinite(value) || value <= 0 || value > 200) return null;
  return match[2]?.toLowerCase() === 'mph' ? value * 1.609344 : value;
}

export function buildRoadLimitQuery(
  samples: ReadonlyArray<[number, number]>,
  radiusMeters: number = QUERY_RADIUS_METERS,
): string {
  const polyline = samples.map(([lng, lat]) => `${lat.toFixed(5)},${lng.toFixed(5)}`).join(',');
  return `[out:json][timeout:60];way["highway"]["maxspeed"](around:${radiusMeters},${polyline});out tags geom;`;
}

/** Overpass JSON → ways with a usable limit; malformed input → []. */
export function parseRoadLimitWays(payload: unknown): RoadLimitWay[] {
  const elements = (payload as { elements?: unknown })?.elements;
  if (!Array.isArray(elements)) return [];
  const ways: RoadLimitWay[] = [];
  for (const element of elements) {
    const tags = element?.tags as Record<string, string> | undefined;
    const geometry = element?.geometry as Array<{ lat?: number; lon?: number }> | undefined;
    const maxspeedKmh = parseRoadMaxspeedKmh(tags?.maxspeed);
    if (maxspeedKmh === null || !Array.isArray(geometry)) continue;
    const coords = geometry
      .filter((p) => Number.isFinite(p?.lat) && Number.isFinite(p?.lon))
      .map((p): [number, number] => [p.lon as number, p.lat as number]);
    if (coords.length >= 2) ways.push({ maxspeedKmh, coords });
  }
  return ways;
}

const DEG = Math.PI / 180;
const EARTH_METERS_PER_DEG = 111_320;

interface Segment {
  ax: number;
  ay: number;
  bx: number;
  by: number;
  kmh: number;
}

/**
 * The limit every PROFILE_STEP_METERS along `route`: the nearest way that
 * runs along the route within MATCH_DISTANCE_METERS, NaN where there is none
 * (untagged road, or only crossing roads nearby).
 */
export function buildRoadLimitProfile(
  route: ReadonlyArray<[number, number]>,
  ways: ReadonlyArray<RoadLimitWay>,
  stepMeters: number = PROFILE_STEP_METERS,
): RoadLimitProfile {
  if (route.length < 2) return new Float32Array(0);
  // Local equirectangular metres around the route start.
  const lat0 = route[0][1];
  const kx = EARTH_METERS_PER_DEG * Math.cos(lat0 * DEG);
  const ky = EARTH_METERS_PER_DEG;
  const toXY = ([lng, lat]: [number, number]): [number, number] => [lng * kx, lat * ky];

  // Grid index of way segments, cells of ~100 m.
  const cell = 100;
  const grid = new Map<string, Segment[]>();
  for (const way of ways) {
    for (let i = 1; i < way.coords.length; i++) {
      const [ax, ay] = toXY(way.coords[i - 1]);
      const [bx, by] = toXY(way.coords[i]);
      const seg: Segment = { ax, ay, bx, by, kmh: way.maxspeedKmh };
      const x0 = Math.floor(Math.min(ax, bx) / cell);
      const x1 = Math.floor(Math.max(ax, bx) / cell);
      const y0 = Math.floor(Math.min(ay, by) / cell);
      const y1 = Math.floor(Math.max(ay, by) / cell);
      if ((x1 - x0 + 1) * (y1 - y0 + 1) > 400) continue; // degenerate long segment
      for (let x = x0; x <= x1; x++) {
        for (let y = y0; y <= y1; y++) {
          const key = `${x}:${y}`;
          const list = grid.get(key);
          if (list) list.push(seg);
          else grid.set(key, [seg]);
        }
      }
    }
  }

  const xy = route.map(toXY);
  let total = 0;
  for (let i = 1; i < xy.length; i++) {
    total += Math.hypot(xy[i][0] - xy[i - 1][0], xy[i][1] - xy[i - 1][1]);
  }
  const count = Math.floor(total / stepMeters) + 1;
  const profile = new Float32Array(count).fill(Number.NaN);
  const maxCos = Math.cos(MATCH_MAX_ANGLE_DEG * DEG);

  let seg = 1;
  let segStart = 0;
  for (let k = 0; k < count; k++) {
    const target = k * stepMeters;
    while (seg < xy.length - 1) {
      const len = Math.hypot(xy[seg][0] - xy[seg - 1][0], xy[seg][1] - xy[seg - 1][1]);
      if (segStart + len >= target) break;
      segStart += len;
      seg++;
    }
    const [ax, ay] = xy[seg - 1];
    const [bx, by] = xy[seg];
    const len = Math.hypot(bx - ax, by - ay);
    if (len === 0) continue;
    const t = Math.min(1, Math.max(0, (target - segStart) / len));
    const px = ax + (bx - ax) * t;
    const py = ay + (by - ay) * t;
    const ux = (bx - ax) / len;
    const uy = (by - ay) / len;

    let best = MATCH_DISTANCE_METERS;
    let bestKmh = Number.NaN;
    const cx = Math.floor(px / cell);
    const cy = Math.floor(py / cell);
    for (let x = cx - 1; x <= cx + 1; x++) {
      for (let y = cy - 1; y <= cy + 1; y++) {
        for (const s of grid.get(`${x}:${y}`) ?? []) {
          const dx = s.bx - s.ax;
          const dy = s.by - s.ay;
          const sl = Math.hypot(dx, dy);
          if (sl === 0) continue;
          // Along the route, either direction; a crossing road is skipped.
          if (Math.abs((dx * ux + dy * uy) / sl) < maxCos) continue;
          const st = Math.min(1, Math.max(0, ((px - s.ax) * dx + (py - s.ay) * dy) / (sl * sl)));
          const d = Math.hypot(px - (s.ax + dx * st), py - (s.ay + dy * st));
          if (d <= best) {
            best = d;
            bestKmh = s.kmh;
          }
        }
      }
    }
    profile[k] = bestKmh;
  }
  return profile;
}

/** Limit (km/h) at `routeMeters` from the start, or null when unknown. */
export function roadLimitAt(
  profile: RoadLimitProfile,
  routeMeters: number,
  stepMeters: number = PROFILE_STEP_METERS,
): number | null {
  if (!Number.isFinite(routeMeters) || profile.length === 0) return null;
  const index = Math.round(routeMeters / stepMeters);
  if (index < 0 || index >= profile.length) return null;
  const value = profile[index];
  return Number.isNaN(value) ? null : value;
}

/** Ways tagged `maxspeed` within `radiusMeters` of a point (no-trip driving). */
export function buildNearbyRoadLimitQuery(lat: number, lng: number, radiusMeters: number): string {
  return `[out:json][timeout:60];way["highway"]["maxspeed"](around:${Math.round(radiusMeters)},${lat.toFixed(5)},${lng.toFixed(5)});out tags geom;`;
}

/**
 * Limit (km/h) of the way the car is on, with no route to follow: the nearest
 * way within MATCH_DISTANCE_METERS + 5 that runs along `headingDeg` (either
 * direction; any way when the course is unknown). Null when none.
 */
export function roadLimitNear(
  ways: ReadonlyArray<RoadLimitWay>,
  position: [number, number],
  headingDeg: number | null,
): number | null {
  const [plng, plat] = position;
  const kx = EARTH_METERS_PER_DEG * Math.cos(plat * DEG);
  const ky = EARTH_METERS_PER_DEG;
  const hasHeading = headingDeg != null && Number.isFinite(headingDeg) && headingDeg >= 0;
  const ux = hasHeading ? Math.sin((headingDeg as number) * DEG) : 0;
  const uy = hasHeading ? Math.cos((headingDeg as number) * DEG) : 0;
  const maxCos = Math.cos(MATCH_MAX_ANGLE_DEG * DEG);
  let best = MATCH_DISTANCE_METERS + 5;
  let bestKmh: number | null = null;
  for (const way of ways) {
    for (let i = 1; i < way.coords.length; i++) {
      const ax = (way.coords[i - 1][0] - plng) * kx;
      const ay = (way.coords[i - 1][1] - plat) * ky;
      const dx = (way.coords[i][0] - plng) * kx - ax;
      const dy = (way.coords[i][1] - plat) * ky - ay;
      const sl = Math.hypot(dx, dy);
      if (sl === 0) continue;
      if (hasHeading && Math.abs((dx * ux + dy * uy) / sl) < maxCos) continue;
      const t = Math.min(1, Math.max(0, -(ax * dx + ay * dy) / (sl * sl)));
      const d = Math.hypot(ax + dx * t, ay + dy * t);
      if (d <= best) {
        best = d;
        bestKmh = way.maxspeedKmh;
      }
    }
  }
  return bestKmh;
}
