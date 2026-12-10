/**
 * Which region packs a route crosses, and which of those are missing.
 *
 * Used to offer, before departure, the packs that would make a trip work
 * offline (map, addresses, speed cameras and limits along the way). Region
 * extents are the real outlines from `constants/regionShapes.json`
 * (scripts/build-region-shapes.mjs): catalog bounding boxes overlap widely, so
 * a box test offered regions a route never enters.
 */

import type { Region } from '../../models/region';
import type { GeoBoundsLike } from '../../constants/regionCatalog';

/** Outer rings per region id, each flattened `[lng0, lat0, lng1, lat1, …]`. */
export type RegionShapes = Record<string, number[][]>;

let bundledShapes: RegionShapes | null = null;

/** The bundled outlines, loaded on first use (≈0.5 MB of JSON). */
export function getRegionShapes(): RegionShapes {
  if (!bundledShapes) {
    // Lazy: half a megabyte of JSON nobody needs until a route is previewed.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    bundledShapes = require('../../constants/regionShapes.json') as RegionShapes;
  }
  return bundledShapes;
}

/** Even–odd point-in-polygon on a flattened ring. */
export function pointInRing(ring: readonly number[], lng: number, lat: number): boolean {
  let inside = false;
  const n = ring.length / 2;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = ring[2 * i];
    const yi = ring[2 * i + 1];
    const xj = ring[2 * j];
    const yj = ring[2 * j + 1];
    if (yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

function inBounds(bounds: GeoBoundsLike, lng: number, lat: number): boolean {
  return (
    lat >= bounds.minLat && lat <= bounds.maxLat && lng >= bounds.minLng && lng <= bounds.maxLng
  );
}

/**
 * True when `region` covers the point: inside its outline when one is known,
 * else inside its bounding box (custom or uncatalogued packs).
 */
export function regionContains(
  region: Pick<Region, 'id' | 'bounds'>,
  lng: number,
  lat: number,
  shapes: RegionShapes,
): boolean {
  if (!inBounds(region.bounds, lng, lat)) return false;
  const rings = shapes[region.id];
  if (!rings || rings.length === 0) return true;
  return rings.some((ring) => pointInRing(ring, lng, lat));
}

const EARTH_RADIUS_M = 6_371_000;

function distanceMeters(a: [number, number], b: [number, number]): number {
  const toRad = Math.PI / 180;
  const dLat = (b[1] - a[1]) * toRad;
  const dLng = (b[0] - a[0]) * toRad * Math.cos(((a[1] + b[1]) / 2) * toRad);
  return EARTH_RADIUS_M * Math.hypot(dLat, dLng);
}

/**
 * Route points about `spacingM` apart, first and last included. Long straight
 * segments are subdivided, so a motorway with sparse vertices cannot skip a
 * region it crosses.
 */
export function sampleRoute(
  coords: readonly [number, number][],
  spacingM = 1000,
): [number, number][] {
  if (coords.length === 0) return [];
  const samples: [number, number][] = [coords[0]];
  let sinceLast = 0;
  for (let i = 1; i < coords.length; i++) {
    const from = coords[i - 1];
    const to = coords[i];
    const length = distanceMeters(from, to);
    if (length === 0) continue;
    let travelled = 0;
    while (sinceLast + (length - travelled) >= spacingM) {
      travelled += spacingM - sinceLast;
      const t = travelled / length;
      samples.push([from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t]);
      sinceLast = 0;
    }
    sinceLast += length - travelled;
  }
  const last = coords[coords.length - 1];
  const tail = samples[samples.length - 1];
  if (tail[0] !== last[0] || tail[1] !== last[1]) samples.push(last);
  return samples;
}

function boundsArea(bounds: GeoBoundsLike): number {
  return (bounds.maxLat - bounds.minLat) * (bounds.maxLng - bounds.minLng);
}

export interface RouteRegionsResult {
  /** Packs the route crosses that are not on the device, in route order. */
  missing: Region[];
  /** Share of sampled route points already covered by a downloaded pack. */
  coveredShare: number;
}

/**
 * The packs to offer for a route.
 *
 * A point is covered when any downloaded pack contains it. For an uncovered
 * point the pack offered is the *largest* candidate containing it: the
 * regional extract (Île-de-France) rather than a city cut of the same extract
 * (Paris), which it already includes — a route through a region uses more of
 * it than one city.
 *
 * @param coords route geometry as `[lng, lat]` pairs (decodePolyline order)
 * @param regions every catalog region, with `downloadStatus`
 */
export function regionsForRoute(
  coords: readonly [number, number][],
  regions: readonly Region[],
  shapes: RegionShapes = getRegionShapes(),
): RouteRegionsResult {
  const samples = sampleRoute(coords);
  if (samples.length === 0) return { missing: [], coveredShare: 1 };

  const downloaded = regions.filter((r) => r.downloadStatus === 'complete');
  // Largest first, so the first containing candidate is the one to offer.
  const candidates = regions
    .filter((r) => r.downloadStatus !== 'complete')
    .slice()
    .sort((a, b) => boundsArea(b.bounds) - boundsArea(a.bounds));

  const missing: Region[] = [];
  const seen = new Set<string>();
  let covered = 0;
  for (const [lng, lat] of samples) {
    if (downloaded.some((r) => regionContains(r, lng, lat, shapes))) {
      covered++;
      continue;
    }
    // A point inside a pack already offered needs nothing more.
    if (missing.some((r) => regionContains(r, lng, lat, shapes))) continue;
    const pick = candidates.find((r) => regionContains(r, lng, lat, shapes));
    if (pick && !seen.has(pick.id)) {
      seen.add(pick.id);
      missing.push(pick);
    }
  }
  return { missing, coveredShare: covered / samples.length };
}

/** Bytes a full pack download takes, from the catalog sizes. */
export function regionDownloadBytes(region: Region): number {
  const fromAssets = (region.assets ?? [])
    .filter((a) => a.name !== 'transit.sqlite')
    .reduce((sum, a) => sum + (a.sizeBytes ?? 0), 0);
  const routing = region.routingSizeBytes ?? 0;
  if (fromAssets > 0) return fromAssets + routing;
  return (region.tilesSizeBytes ?? 0) + routing + (region.geocodingSizeBytes ?? 0);
}
