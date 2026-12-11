import {
  MAX_CAMERA_OFFSET_METERS,
  cameraPositionFraction,
  zoneLengthMeters,
  type SpeedCamera,
} from './controlZones';
import { parseRoadMaxspeedKmh } from '../speedLimits/osmRoadLimits';

/**
 * Speed-check zones around the car with no route (map browsing, driving
 * without a trip). A trip has `controlZoneSession`, whose zones are route
 * intervals; here there is no route, so each zone is traced along the road the
 * camera stands on, following that road across OSM way splits.
 *
 * Same rules as the trip: the zone length comes from the limit and the camera
 * sits at its id-derived fraction, so the drawn line does not point at it.
 * Camera coordinates never leave this module.
 */

/** Main roads are followed for a full zone; minor roads only near cameras. */
const MAIN_ROADS = '^(motorway|trunk|primary|secondary|tertiary)(_link)?$';
const MINOR_ROADS = '^(unclassified|residential|living_street)$';
/** A continuation turning more than this at a way junction is another road. */
const MAX_TURN_DEG = 50;

export interface ZoneRoadWay {
  highway: string;
  maxspeedKmh: number | null;
  /** [lng, lat] vertices. */
  coords: Array<[number, number]>;
}

/** Cameras within `radiusMeters` of a point, and the roads to trace their zones on. */
export function buildNearbyZoneQuery(lat: number, lng: number, radiusMeters: number): string {
  const at = `${lat.toFixed(5)},${lng.toFixed(5)}`;
  return (
    `[out:json][timeout:60];node["highway"="speed_camera"](around:${Math.round(radiusMeters)},${at})->.c;.c out;` +
    `(way(around.c:2000)["highway"~"${MAIN_ROADS}"];way(around.c:300)["highway"~"${MINOR_ROADS}"];);out tags geom;`
  );
}

/** Overpass JSON → roads; malformed elements skipped. */
export function parseZoneRoadWays(payload: unknown): ZoneRoadWay[] {
  const elements = (payload as { elements?: unknown })?.elements;
  if (!Array.isArray(elements)) return [];
  const ways: ZoneRoadWay[] = [];
  for (const element of elements) {
    if (element?.type !== 'way') continue;
    const tags = (element.tags ?? {}) as Record<string, string>;
    const geometry = element.geometry as Array<{ lat?: number; lon?: number }> | undefined;
    if (!Array.isArray(geometry) || typeof tags.highway !== 'string') continue;
    const coords = geometry
      .filter((p) => Number.isFinite(p?.lat) && Number.isFinite(p?.lon))
      .map((p): [number, number] => [p.lon as number, p.lat as number]);
    if (coords.length >= 2) {
      ways.push({
        highway: tags.highway,
        maxspeedKmh: parseRoadMaxspeedKmh(tags.maxspeed),
        coords,
      });
    }
  }
  return ways;
}

const DEG = Math.PI / 180;
const M_PER_DEG = 111_320;

function meters(a: [number, number], b: [number, number]): number {
  const kx = M_PER_DEG * Math.cos(((a[1] + b[1]) / 2) * DEG);
  return Math.hypot((b[0] - a[0]) * kx, (b[1] - a[1]) * M_PER_DEG);
}

/** Bearing-free direction vector in local metres, unit length (0,0 when degenerate). */
function direction(a: [number, number], b: [number, number]): [number, number] {
  const kx = M_PER_DEG * Math.cos(((a[1] + b[1]) / 2) * DEG);
  const dx = (b[0] - a[0]) * kx;
  const dy = (b[1] - a[1]) * M_PER_DEG;
  const len = Math.hypot(dx, dy);
  return len > 0 ? [dx / len, dy / len] : [0, 0];
}

const key = (p: [number, number]) => `${p[0].toFixed(6)},${p[1].toFixed(6)}`;

interface Projection {
  way: number;
  segment: number;
  point: [number, number];
  offset: number;
}

function nearestRoad(ways: ReadonlyArray<ZoneRoadWay>, p: [number, number]): Projection | null {
  let best: Projection | null = null;
  const kx = M_PER_DEG * Math.cos(p[1] * DEG);
  ways.forEach((way, w) => {
    for (let i = 0; i < way.coords.length - 1; i++) {
      const ax = (way.coords[i][0] - p[0]) * kx;
      const ay = (way.coords[i][1] - p[1]) * M_PER_DEG;
      const dx = (way.coords[i + 1][0] - p[0]) * kx - ax;
      const dy = (way.coords[i + 1][1] - p[1]) * M_PER_DEG - ay;
      const lenSq = dx * dx + dy * dy;
      const t = lenSq > 0 ? Math.min(1, Math.max(0, -(ax * dx + ay * dy) / lenSq)) : 0;
      const offset = Math.hypot(ax + dx * t, ay + dy * t);
      if (!best || offset < best.offset) {
        const [lng0, lat0] = way.coords[i];
        const [lng1, lat1] = way.coords[i + 1];
        best = {
          way: w,
          segment: i,
          point: [lng0 + (lng1 - lng0) * t, lat0 + (lat1 - lat0) * t],
          offset,
        };
      }
    }
  });
  return best;
}

/**
 * Walks `distance` metres from `start` along way `w`, towards vertex index
 * `next` and then onwards in steps of `step` (+1 / -1), continuing onto the
 * straightest connecting way at each way end.
 */
function walk(
  ways: ReadonlyArray<ZoneRoadWay>,
  ends: Map<string, Array<{ way: number; index: number }>>,
  start: [number, number],
  w: number,
  next: number,
  step: 1 | -1,
  distance: number,
): Array<[number, number]> {
  const line: Array<[number, number]> = [start];
  let remaining = distance;
  let pos = start;
  let way = w;
  let index = next;
  let dir = direction(start, ways[w].coords[next]);
  const visited = new Set<number>([w]);
  const maxCos = Math.cos(MAX_TURN_DEG * DEG);
  for (let guard = 0; guard < 2000 && remaining > 0; guard++) {
    const coords = ways[way].coords;
    const target = coords[index];
    const len = meters(pos, target);
    if (len >= remaining) {
      const t = len > 0 ? remaining / len : 0;
      line.push([pos[0] + (target[0] - pos[0]) * t, pos[1] + (target[1] - pos[1]) * t]);
      break;
    }
    remaining -= len;
    if (len > 0) dir = direction(pos, target);
    line.push(target);
    pos = target;
    const after = index + step;
    if (after >= 0 && after < coords.length) {
      index = after;
      continue;
    }
    // End of this way: continue on the connecting way that turns least.
    let best: { way: number; index: number; step: 1 | -1; cos: number } | null = null;
    for (const end of ends.get(key(target)) ?? []) {
      if (visited.has(end.way)) continue;
      const c = ways[end.way].coords;
      // The next way may start here or merely pass through: try both ways out.
      for (const nextStep of [1, -1] as const) {
        const nextIndex = end.index + nextStep;
        if (nextIndex < 0 || nextIndex >= c.length) continue;
        const d = direction(target, c[nextIndex]);
        const cos = d[0] * dir[0] + d[1] * dir[1];
        if (cos >= maxCos && (!best || cos > best.cos)) {
          best = { way: end.way, index: nextIndex, step: nextStep, cos };
        }
      }
    }
    if (!best) break;
    visited.add(best.way);
    way = best.way;
    index = best.index;
    step = best.step;
  }
  return line;
}

/** One polyline per camera standing on a known road. */
export function buildNearbyZoneLines(
  cameras: ReadonlyArray<SpeedCamera>,
  ways: ReadonlyArray<ZoneRoadWay>,
): Array<Array<[number, number]>> {
  const ends = new Map<string, Array<{ way: number; index: number }>>();
  // Every vertex, not only way ends: a road often continues on a way that
  // passes through the junction rather than starting at it.
  ways.forEach((way, w) => {
    for (let index = 0; index < way.coords.length; index++) {
      const k = key(way.coords[index]);
      const list = ends.get(k);
      if (list) list.push({ way: w, index });
      else ends.set(k, [{ way: w, index }]);
    }
  });

  const lines: Array<Array<[number, number]>> = [];
  for (const camera of cameras) {
    const projection = nearestRoad(ways, [camera.lng, camera.lat]);
    if (!projection || projection.offset > MAX_CAMERA_OFFSET_METERS) continue;
    const road = ways[projection.way];
    const length = zoneLengthMeters(camera.maxspeedKmh ?? road.maxspeedKmh);
    const fraction = cameraPositionFraction(camera.id);
    const back = walk(
      ways,
      ends,
      projection.point,
      projection.way,
      projection.segment,
      -1,
      length * fraction,
    );
    const ahead = walk(
      ways,
      ends,
      projection.point,
      projection.way,
      projection.segment + 1,
      1,
      length * (1 - fraction),
    );
    const line = [...back.reverse(), ...ahead.slice(1)];
    if (line.length >= 2) lines.push(line);
  }
  return lines;
}
