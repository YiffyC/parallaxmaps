import type { NormalizedTrafficSegment } from '../../models/traffic';
import { DEFAULT_ROUTE_COLOR } from '../traffic/routeTrafficService';
import { getRouteTrafficGeoJSON } from '../traffic/routeTrafficCache';

export interface CarPlayTrafficRange {
  /** Hex color (`#RRGGBB`) for the segment core. */
  color: string;
  /** Inclusive shape-point indices into the route's decoded polyline. */
  from: number;
  to: number;
}

/**
 * Convert traffic-colored route runs into compact index ranges for CarPlay.
 *
 * The native side decodes the same precision-6 polyline, so shape indices
 * align 1:1 and only `{color, from, to}` triples cross the bridge — never
 * full coordinate arrays.
 *
 * Returns `null` when there is nothing worth sending: no traffic data, or a
 * single default-blue run (the native map already draws the blue fallback).
 */
export function buildCarPlayTrafficRanges(
  geometry: string,
  segments: NormalizedTrafficSegment[],
): CarPlayTrafficRange[] | null {
  if (segments.length === 0) return null;

  // Shared with the on-phone route layer and the ETA readout: the decode and
  // the whole-route match are memoised on (geometry, segments identity).
  const { collection, coordinates } = getRouteTrafficGeoJSON(geometry, segments);
  if (coordinates.length < 2) return null;

  const { features } = collection;
  if (features.length === 0) return null;
  if (features.length === 1 && features[0].properties.color === DEFAULT_ROUTE_COLOR) {
    return null;
  }

  // Runs partition the route's pairs contiguously and share endpoints, so a
  // cursor over the decoded shape points maps each run to indices.
  const ranges: CarPlayTrafficRange[] = [];
  let cursor = 0;
  for (const feature of features) {
    const count = feature.geometry.coordinates.length;
    if (count < 2) continue;
    ranges.push({
      color: feature.properties.color,
      from: cursor,
      to: cursor + count - 1,
    });
    cursor += count - 1;
  }
  return ranges.length > 0 ? ranges : null;
}

/** Stable signature for change-detection so identical data isn't re-sent. */
export function trafficRangesSignature(ranges: CarPlayTrafficRange[] | null): string {
  if (!ranges) return '';
  return ranges.map((r) => `${r.color}:${r.from}-${r.to}`).join(';');
}

/** Violet of the phone's speed-check zones (`nav.controlZone`). */
export const CONTROL_ZONE_COLOR = '#BF5AF2';

function squaredDistance(a: [number, number], b: [number, number]): number {
  const dx = a[0] - b[0];
  const dy = a[1] - b[1];
  return dx * dx + dy * dy;
}

function nearestIndex(coords: ReadonlyArray<[number, number]>, point: [number, number], from = 0) {
  let best = from;
  let bestDistance = Infinity;
  for (let i = from; i < coords.length; i++) {
    const d = squaredDistance(coords[i], point);
    if (d < bestDistance) {
      bestDistance = d;
      best = i;
    }
  }
  return best;
}

/**
 * Shape-point index intervals of the control-zone polylines on the route
 * (`trafficStore.controlZoneLines`, [lng, lat]). Zone ends are interpolated
 * points; each snaps to its nearest route vertex, the end searched after the
 * start so a route that loops back does not invert the interval.
 */
export function controlZoneIndexIntervals(
  routeCoords: ReadonlyArray<[number, number]>,
  zoneLines: ReadonlyArray<ReadonlyArray<[number, number]>>,
): Array<[number, number]> {
  const intervals: Array<[number, number]> = [];
  if (routeCoords.length < 2) return intervals;
  for (const line of zoneLines) {
    if (line.length < 2) continue;
    const from = nearestIndex(routeCoords, line[0]);
    const to = nearestIndex(routeCoords, line[line.length - 1], from);
    if (to > from) intervals.push([from, to]);
  }
  return intervals.sort((a, b) => a[0] - b[0]);
}

/**
 * The traffic ranges with the control-zone intervals painted violet on top.
 * The result is still a contiguous partition of the route (the native map
 * draws one layer per colour in no fixed order, so overlapping ranges could
 * hide the violet). With no traffic, the rest of the route keeps the default
 * blue. Returns `ranges` unchanged when there is no zone.
 */
export function overlayControlZones(
  ranges: CarPlayTrafficRange[] | null,
  intervals: ReadonlyArray<[number, number]>,
  pointCount: number,
  color: string = CONTROL_ZONE_COLOR,
): CarPlayTrafficRange[] | null {
  const last = pointCount - 1;
  const zones = intervals
    .map(([a, b]): [number, number] => [Math.max(0, a), Math.min(last, b)])
    .filter(([a, b]) => b > a);
  if (zones.length === 0 || pointCount < 2) return ranges;

  const base = ranges ?? [{ color: DEFAULT_ROUTE_COLOR, from: 0, to: last }];
  const result: CarPlayTrafficRange[] = [];
  for (const range of base) {
    let pieces: Array<[number, number]> = [[range.from, range.to]];
    for (const [a, b] of zones) {
      pieces = pieces.flatMap(([f, t]): Array<[number, number]> => {
        if (b <= f || a >= t) return [[f, t]];
        const kept: Array<[number, number]> = [];
        if (a > f) kept.push([f, a]);
        if (b < t) kept.push([b, t]);
        return kept;
      });
    }
    for (const [f, t] of pieces) if (t > f) result.push({ color: range.color, from: f, to: t });
  }
  for (const [a, b] of zones) result.push({ color, from: a, to: b });
  return result.sort((x, y) => x.from - y.from);
}
