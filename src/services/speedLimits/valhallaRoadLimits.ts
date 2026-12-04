import { PROFILE_STEP_METERS, type RoadLimitProfile } from './osmRoadLimits';
import { APP_USER_AGENT } from '../../constants/userAgent';

/**
 * Posted limits along a route from Valhalla's `trace_attributes`, on the public
 * FOSSGIS instances (the same open community servers the routing cascade
 * already falls back to).
 *
 * One request returns every edge the route runs on with its `speed_limit`, so
 * a whole trip is covered in about a second: measured 243 km Nevers → Paris in
 * two requests, 1.5 s, 99 % of the distance with a limit. The Overpass corridor
 * queries it replaces took 20–70 s on the public mirrors (one hung, one serving
 * an error page), which is why the speed sign often never appeared.
 */

export const TRACE_ENDPOINTS = [
  'https://valhalla1.openstreetmap.de/trace_attributes',
  'https://valhalla2.openstreetmap.de/trace_attributes',
] as const;

/** The FOSSGIS instances refuse traces over 200 km; stay well under. */
export const TRACE_CHUNK_METERS = 150_000;
const TRACE_TIMEOUT_MS = 15_000;

export interface TraceEdge {
  /** Edge length in metres. */
  lengthMeters: number;
  /** Posted limit in km/h, or null when the edge has none. */
  speedLimitKmh: number | null;
}

/** Route split into chunks of at most `maxMeters`; consecutive chunks share a vertex. */
export interface TraceChunk {
  /** [lng, lat] vertices. */
  coords: Array<[number, number]>;
  /** Route distance (m) at the chunk's first vertex. */
  startMeters: number;
  /** Route length (m) of the chunk. */
  lengthMeters: number;
}

const DEG = Math.PI / 180;

function meters(a: [number, number], b: [number, number]): number {
  const kx = 111_320 * Math.cos(((a[1] + b[1]) / 2) * DEG);
  return Math.hypot((b[0] - a[0]) * kx, (b[1] - a[1]) * 111_320);
}

export function splitRouteForTrace(
  route: ReadonlyArray<[number, number]>,
  maxMeters: number = TRACE_CHUNK_METERS,
): TraceChunk[] {
  if (route.length < 2) return [];
  const chunks: TraceChunk[] = [];
  let current: TraceChunk = { coords: [route[0]], startMeters: 0, lengthMeters: 0 };
  for (let i = 1; i < route.length; i++) {
    const step = meters(route[i - 1], route[i]);
    current.coords.push(route[i]);
    current.lengthMeters += step;
    if (current.lengthMeters >= maxMeters && i < route.length - 1) {
      chunks.push(current);
      current = {
        coords: [route[i]],
        startMeters: current.startMeters + current.lengthMeters,
        lengthMeters: 0,
      };
    }
  }
  chunks.push(current);
  return chunks;
}

/** `trace_attributes` JSON → edges; malformed input → []. */
export function parseTraceEdges(payload: unknown): TraceEdge[] {
  const edges = (payload as { edges?: unknown })?.edges;
  if (!Array.isArray(edges)) return [];
  const out: TraceEdge[] = [];
  for (const edge of edges) {
    const km = Number((edge as { length?: unknown })?.length);
    if (!Number.isFinite(km) || km < 0) continue;
    const raw = Number((edge as { speed_limit?: unknown })?.speed_limit);
    out.push({
      lengthMeters: km * 1000,
      speedLimitKmh: Number.isFinite(raw) && raw > 0 && raw <= 200 ? raw : null,
    });
  }
  return out;
}

/**
 * Writes one chunk's edges into the route profile (a limit every
 * PROFILE_STEP_METERS). Edge lengths follow the snapped road, which differs a
 * little from the route polyline, so they are scaled to the chunk's own length
 * to keep the limits aligned with the car's route distance.
 */
export function applyTraceEdges(
  profile: RoadLimitProfile,
  chunk: TraceChunk,
  edges: ReadonlyArray<TraceEdge>,
  stepMeters: number = PROFILE_STEP_METERS,
): void {
  const edgeTotal = edges.reduce((sum, e) => sum + e.lengthMeters, 0);
  if (edgeTotal <= 0 || chunk.lengthMeters <= 0) return;
  const scale = chunk.lengthMeters / edgeTotal;
  let at = chunk.startMeters;
  for (const edge of edges) {
    const end = at + edge.lengthMeters * scale;
    if (edge.speedLimitKmh !== null) {
      const from = Math.max(0, Math.ceil(at / stepMeters));
      const to = Math.min(profile.length - 1, Math.floor(end / stepMeters));
      for (let k = from; k <= to; k++) profile[k] = edge.speedLimitKmh;
    }
    at = end;
  }
}

/** Empty profile (all unknown) sized for a route of `lengthMeters`. */
export function emptyProfile(
  lengthMeters: number,
  stepMeters: number = PROFILE_STEP_METERS,
): RoadLimitProfile {
  return new Float32Array(Math.floor(lengthMeters / stepMeters) + 1).fill(Number.NaN);
}

/** One chunk's edges, from the first FOSSGIS instance that answers. */
export async function fetchTraceEdges(
  chunk: TraceChunk,
  fetchImpl: typeof fetch = fetch,
): Promise<TraceEdge[]> {
  const body = JSON.stringify({
    shape: chunk.coords.map(([lon, lat]) => ({ lat, lon })),
    shape_match: 'map_snap',
    costing: 'auto',
    filters: { attributes: ['edge.speed_limit', 'edge.length'], action: 'include' },
  });
  let lastError: unknown = null;
  for (const endpoint of TRACE_ENDPOINTS) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TRACE_TIMEOUT_MS);
    try {
      const res = await fetchImpl(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'User-Agent': APP_USER_AGENT,
        },
        body,
        signal: controller.signal,
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const edges = parseTraceEdges(await res.json());
      if (edges.length === 0) throw new Error('no edges');
      return edges;
    } catch (error) {
      lastError = error;
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

/** At most this many locations per on-device request (ends included). */
export const DEVICE_MAX_POINTS = 150;
/** Spacing of the `through` points that pin the on-device route to the active one. */
export const DEVICE_POINT_SPACING_METERS = 1_000;

/**
 * Route vertices to pin an on-device route to the active one: both ends, plus
 * one vertex every `spacing` metres (widened for long routes so the request
 * stays under `maxPoints`).
 */
export function throughPoints(
  route: ReadonlyArray<[number, number]>,
  spacing: number = DEVICE_POINT_SPACING_METERS,
  maxPoints: number = DEVICE_MAX_POINTS,
): Array<{ lat: number; lng: number }> {
  if (route.length < 2) return [];
  let total = 0;
  for (let i = 1; i < route.length; i++) total += meters(route[i - 1], route[i]);
  const step = Math.max(spacing, total / Math.max(1, maxPoints - 1));
  const out: Array<{ lat: number; lng: number }> = [{ lat: route[0][1], lng: route[0][0] }];
  let since = 0;
  for (let i = 1; i < route.length - 1; i++) {
    since += meters(route[i - 1], route[i]);
    if (since >= step) {
      out.push({ lat: route[i][1], lng: route[i][0] });
      since = 0;
    }
  }
  const last = route[route.length - 1];
  out.push({ lat: last[1], lng: last[0] });
  return out;
}

/** Native per-segment arrays → edges (km/h, null for unknown/unlimited). */
export function edgesFromDevice(result: { lengths: number[]; limits: number[] }): TraceEdge[] {
  const out: TraceEdge[] = [];
  const n = Math.min(result.lengths?.length ?? 0, result.limits?.length ?? 0);
  for (let i = 0; i < n; i++) {
    const length = Number(result.lengths[i]);
    if (!Number.isFinite(length) || length < 0) continue;
    const limit = Number(result.limits[i]);
    out.push({
      lengthMeters: length,
      speedLimitKmh: Number.isFinite(limit) && limit > 0 && limit <= 200 ? limit : null,
    });
  }
  return out;
}
