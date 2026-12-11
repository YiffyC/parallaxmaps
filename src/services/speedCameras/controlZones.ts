import { haversineMetersLngLat } from '../../utils/routeSnap';
import { routeCumulativeDistances } from '../traffic/congestionAhead';

/**
 * Speed-camera "control zones" (zones de contrôle).
 *
 * French law (décret 2012-3) forbids driver-assistance apps from revealing the
 * exact position of a speed camera. The accepted practice is to announce a
 * zone of fixed length that contains the camera somewhere inside it. This
 * module turns raw camera points into such zones along the active route.
 *
 * Camera coordinates never leave this module: callers only ever receive
 * route-distance intervals, so no screen can plot the precise location.
 */

/** A speed camera as read from OSM (`highway=speed_camera`). Internal input only. */
export interface SpeedCamera {
  id: string;
  lat: number;
  lng: number;
  /** Enforced limit in km/h, from the OSM `maxspeed` tag, when known. */
  maxspeedKmh: number | null;
}

/** A stretch of the active route containing at least one camera. */
export interface ControlZone {
  /** Route distance (metres from the route start) where the zone begins. */
  startMeters: number;
  /** Route distance where the zone ends. */
  endMeters: number;
  /**
   * Lowest enforced limit among the zone's cameras (OSM `maxspeed`, km/h);
   * null when no camera of the zone is tagged.
   */
  maxspeedKmh: number | null;
}

export type ControlZoneStatus =
  | { state: 'approaching'; zone: ControlZone; distanceToStartMeters: number }
  | { state: 'inside'; zone: ControlZone; remainingMeters: number };

/** Zone lengths used by French driver-assistance apps since 2012. */
export const ZONE_LENGTH_MOTORWAY_METERS = 4_000;
export const ZONE_LENGTH_RURAL_METERS = 2_000;
export const ZONE_LENGTH_URBAN_METERS = 300;

/** Cameras farther than this from the route polyline are on another road. */
export const MAX_CAMERA_OFFSET_METERS = 40;

/** Approach warning distance ahead of a zone start. */
export const DEFAULT_APPROACH_METERS = 1_000;

/**
 * Zone length for a camera, from its enforced limit:
 * ≥ 110 km/h is a motorway, ≤ 50 km/h is built-up, anything else (or an
 * unknown limit) is treated as a rural road.
 */
export function zoneLengthMeters(maxspeedKmh: number | null): number {
  if (maxspeedKmh === null) return ZONE_LENGTH_RURAL_METERS;
  if (maxspeedKmh >= 110) return ZONE_LENGTH_MOTORWAY_METERS;
  if (maxspeedKmh <= 50) return ZONE_LENGTH_URBAN_METERS;
  return ZONE_LENGTH_RURAL_METERS;
}

/**
 * Parse an OSM `maxspeed` value into km/h. Accepts `"90"`, `"90 km/h"` and
 * `"55 mph"`; returns null for non-numeric values such as `"FR:urban"`.
 */
export function parseMaxspeedKmh(raw: string | undefined): number | null {
  if (!raw) return null;
  const match = /^\s*(\d+(?:\.\d+)?)\s*(mph|km\/h|kmh)?\s*$/i.exec(raw);
  if (!match) return null;
  const value = Number(match[1]);
  if (!Number.isFinite(value) || value <= 0) return null;
  return match[2]?.toLowerCase() === 'mph' ? value * 1.609344 : value;
}

interface OverpassNode {
  type?: string;
  id?: number;
  lat?: number;
  lon?: number;
  tags?: Record<string, string>;
}

/** Overpass JSON → cameras. Malformed elements are skipped, never thrown on. */
export function parseSpeedCameras(payload: unknown): SpeedCamera[] {
  const elements = (payload as { elements?: unknown })?.elements;
  if (!Array.isArray(elements)) return [];
  const cameras: SpeedCamera[] = [];
  for (const element of elements as OverpassNode[]) {
    if (element?.type !== 'node') continue;
    if (typeof element.lat !== 'number' || typeof element.lon !== 'number') continue;
    if (typeof element.id !== 'number') continue;
    cameras.push({
      id: `node/${element.id}`,
      lat: element.lat,
      lng: element.lon,
      maxspeedKmh: parseMaxspeedKmh(element.tags?.maxspeed),
    });
  }
  return cameras;
}

/**
 * Stable fraction in [0.1, 0.9] derived from the camera id (FNV-1a), giving
 * where the camera sits inside its zone. Stable so the zone does not jump on
 * every reroute; spread so the zone edges do not point at the camera.
 */
export function cameraPositionFraction(cameraId: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < cameraId.length; i++) {
    hash ^= cameraId.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return 0.1 + (hash / 0xffffffff) * 0.8;
}

/** Project a point onto the route: distance along it and distance from it. */
function projectOntoRoute(
  point: [number, number],
  coords: ReadonlyArray<[number, number]>,
  cumulative: ReadonlyArray<number>,
): { alongMeters: number; offsetMeters: number } {
  let offsetMeters = Infinity;
  let alongMeters = 0;
  for (let i = 0; i < coords.length - 1; i++) {
    const a = coords[i];
    const b = coords[i + 1];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const lenSq = dx * dx + dy * dy;
    let t = lenSq > 0 ? ((point[0] - a[0]) * dx + (point[1] - a[1]) * dy) / lenSq : 0;
    t = Math.max(0, Math.min(1, t));
    const distance = haversineMetersLngLat(point[0], point[1], a[0] + t * dx, a[1] + t * dy);
    if (distance < offsetMeters) {
      offsetMeters = distance;
      alongMeters = cumulative[i] + t * (cumulative[i + 1] - cumulative[i]);
    }
  }
  return { alongMeters, offsetMeters };
}

/**
 * Build the control zones of a route. Cameras off the route are dropped, each
 * remaining camera gets a zone of {@link zoneLengthMeters} placed around it at
 * {@link cameraPositionFraction}, and overlapping zones are merged. Zones are
 * clamped to the route and returned in route order.
 */
export function buildControlZones(
  routeCoords: ReadonlyArray<[number, number]>,
  cameras: ReadonlyArray<SpeedCamera>,
): ControlZone[] {
  if (routeCoords.length < 2 || cameras.length === 0) return [];
  const cumulative = routeCumulativeDistances(routeCoords);
  const routeLength = cumulative[cumulative.length - 1];

  const zones: ControlZone[] = [];
  for (const camera of cameras) {
    const { alongMeters, offsetMeters } = projectOntoRoute(
      [camera.lng, camera.lat],
      routeCoords,
      cumulative,
    );
    if (offsetMeters > MAX_CAMERA_OFFSET_METERS) continue;
    const length = zoneLengthMeters(camera.maxspeedKmh);
    const start = alongMeters - length * cameraPositionFraction(camera.id);
    zones.push({
      startMeters: Math.max(0, start),
      endMeters: Math.min(routeLength, start + length),
      maxspeedKmh: camera.maxspeedKmh,
    });
  }

  zones.sort((a, b) => a.startMeters - b.startMeters);
  const merged: ControlZone[] = [];
  for (const zone of zones) {
    const last = merged[merged.length - 1];
    if (last && zone.startMeters <= last.endMeters) {
      last.endMeters = Math.max(last.endMeters, zone.endMeters);
      if (zone.maxspeedKmh !== null) {
        last.maxspeedKmh =
          last.maxspeedKmh === null
            ? zone.maxspeedKmh
            : Math.min(last.maxspeedKmh, zone.maxspeedKmh);
      }
    } else {
      merged.push({ ...zone });
    }
  }
  return merged;
}

/**
 * Where the vehicle stands relative to the zones: inside one, approaching the
 * next within `approachMeters`, or neither (null).
 */
export function controlZoneStatus(
  zones: ReadonlyArray<ControlZone>,
  currentRouteMeters: number,
  approachMeters: number = DEFAULT_APPROACH_METERS,
): ControlZoneStatus | null {
  for (const zone of zones) {
    if (currentRouteMeters >= zone.startMeters && currentRouteMeters <= zone.endMeters) {
      return { state: 'inside', zone, remainingMeters: zone.endMeters - currentRouteMeters };
    }
    if (zone.startMeters > currentRouteMeters) {
      const distanceToStartMeters = zone.startMeters - currentRouteMeters;
      return distanceToStartMeters <= approachMeters
        ? { state: 'approaching', zone, distanceToStartMeters }
        : null;
    }
  }
  return null;
}

/**
 * The stretch of the route between two route distances, as a polyline with
 * interpolated end points. Empty when the interval is empty or off the route.
 */
export function sliceRoute(
  routeCoords: ReadonlyArray<[number, number]>,
  startMeters: number,
  endMeters: number,
): Array<[number, number]> {
  if (routeCoords.length < 2 || endMeters <= startMeters) return [];
  const cumulative = routeCumulativeDistances(routeCoords);
  const at = (i: number, meters: number): [number, number] => {
    const span = cumulative[i + 1] - cumulative[i];
    const t = span > 0 ? (meters - cumulative[i]) / span : 0;
    const [lng0, lat0] = routeCoords[i];
    const [lng1, lat1] = routeCoords[i + 1];
    return [lng0 + (lng1 - lng0) * t, lat0 + (lat1 - lat0) * t];
  };

  const line: Array<[number, number]> = [];
  for (let i = 0; i < routeCoords.length - 1; i++) {
    const segStart = cumulative[i];
    const segEnd = cumulative[i + 1];
    if (segEnd < startMeters) continue;
    if (segStart > endMeters) break;
    if (line.length === 0) line.push(at(i, Math.max(startMeters, segStart)));
    if (segEnd <= endMeters) {
      line.push(routeCoords[i + 1]);
    } else {
      line.push(at(i, endMeters));
      break;
    }
  }
  return line.length >= 2 ? line : [];
}

/** Polylines of the zones not yet fully driven past, in route order. */
export function controlZoneLines(
  routeCoords: ReadonlyArray<[number, number]>,
  zones: ReadonlyArray<ControlZone>,
  currentRouteMeters: number,
): Array<Array<[number, number]>> {
  return zones
    .filter((zone) => zone.endMeters > currentRouteMeters)
    .map((zone) => sliceRoute(routeCoords, zone.startMeters, zone.endMeters))
    .filter((line) => line.length >= 2);
}
