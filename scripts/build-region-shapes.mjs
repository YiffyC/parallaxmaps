#!/usr/bin/env node
/**
 * build-region-shapes.mjs — write `src/constants/regionShapes.json`, the real
 * outline of every catalog region, from Geofabrik's extract polygons.
 *
 * The catalog only knows each region's bounding box, and boxes of neighbouring
 * regions overlap widely: a route from Nevers to Strasbourg "touched" regions
 * it never enters. The app uses these outlines to tell which packs a route
 * actually crosses (src/services/regions/routeRegions.ts).
 *
 * A region's coverage is its Geofabrik polygon clipped to its catalog bbox (a
 * metro pack is a bbox cut of a larger extract). Outlines are simplified
 * (Douglas–Peucker, ~1 km) and rounded to 0.001° (~100 m): plenty to decide
 * which pack a road is in, small enough to bundle. Holes are dropped, so a
 * shape can only over-cover, never miss.
 *
 * Usage:
 *   node scripts/build-region-shapes.mjs [--index path/to/index-v1.json] [--check]
 *
 * Without --index the index is downloaded from download.geofabrik.de.
 * --check exits 1 when the output would change, writing nothing.
 */

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const CATALOG_PATH = resolve('scripts/regions.json');
const OUT_PATH = resolve('src/constants/regionShapes.json');
const INDEX_URL = 'https://download.geofabrik.de/index-v1.json';
const TOLERANCE_DEG = 0.01;
const PRECISION = 1000;

/** `europe/france/bourgogne` from either Geofabrik URL layout. */
export function extractPath(url) {
  const match = /download\.geofabrik\.de\/(.+)-latest\.osm\.pbf$/.exec(url ?? '');
  if (!match) return null;
  const parts = match[1].split('/');
  // `…/bourgogne/bourgogne-latest` and `…/bourgogne-latest` both name bourgogne.
  if (parts.length >= 2 && parts[parts.length - 1] === parts[parts.length - 2]) parts.pop();
  return parts.join('/');
}

function perpendicularDistance([x, y], [x1, y1], [x2, y2]) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len2 = dx * dx + dy * dy;
  if (len2 === 0) return Math.hypot(x - x1, y - y1);
  const t = Math.max(0, Math.min(1, ((x - x1) * dx + (y - y1) * dy) / len2));
  return Math.hypot(x - (x1 + t * dx), y - (y1 + t * dy));
}

/** Douglas–Peucker, iterative (rings run to tens of thousands of points). */
export function simplify(points, tolerance) {
  if (points.length <= 3) return points.slice();
  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;
  const stack = [[0, points.length - 1]];
  while (stack.length > 0) {
    const [first, last] = stack.pop();
    let maxDist = 0;
    let index = -1;
    for (let i = first + 1; i < last; i++) {
      const d = perpendicularDistance(points[i], points[first], points[last]);
      if (d > maxDist) {
        maxDist = d;
        index = i;
      }
    }
    if (index !== -1 && maxDist > tolerance) {
      keep[index] = 1;
      stack.push([first, index], [index, last]);
    }
  }
  return points.filter((_, i) => keep[i]);
}

/** Sutherland–Hodgman clip of a ring against an axis-aligned box. */
export function clipRingToBox(ring, box) {
  const edges = [
    (p) => p[0] >= box.minLng,
    (p) => p[0] <= box.maxLng,
    (p) => p[1] >= box.minLat,
    (p) => p[1] <= box.maxLat,
  ];
  const cut = [
    (a, b) => intersectAtX(a, b, box.minLng),
    (a, b) => intersectAtX(a, b, box.maxLng),
    (a, b) => intersectAtY(a, b, box.minLat),
    (a, b) => intersectAtY(a, b, box.maxLat),
  ];
  let output = ring;
  for (let e = 0; e < 4; e++) {
    const input = output;
    output = [];
    if (input.length === 0) break;
    for (let i = 0; i < input.length; i++) {
      const current = input[i];
      const previous = input[(i + input.length - 1) % input.length];
      const inCurrent = edges[e](current);
      const inPrevious = edges[e](previous);
      if (inCurrent) {
        if (!inPrevious) output.push(cut[e](previous, current));
        output.push(current);
      } else if (inPrevious) {
        output.push(cut[e](previous, current));
      }
    }
  }
  return output;
}

function intersectAtX([x1, y1], [x2, y2], x) {
  const t = (x - x1) / (x2 - x1);
  return [x, y1 + t * (y2 - y1)];
}

function intersectAtY([x1, y1], [x2, y2], y) {
  const t = (y - y1) / (y2 - y1);
  return [x1 + t * (x2 - x1), y];
}

function ringArea(ring) {
  let area = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    area += (ring[j][0] + ring[i][0]) * (ring[j][1] - ring[i][1]);
  }
  return Math.abs(area / 2);
}

const round = (n) => Math.round(n * PRECISION) / PRECISION;

/**
 * Outer rings of a GeoJSON (Multi)Polygon, simplified, clipped to `box`, and
 * flattened to `[lng0, lat0, lng1, lat1, …]` per ring.
 */
export function regionShape(geometry, box) {
  const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
  const rings = [];
  for (const polygon of polygons) {
    const outer = polygon[0];
    // Drop the closing point: the clip and the app treat rings as closed.
    const open =
      outer.length > 1 && outer[0][0] === outer.at(-1)[0] && outer[0][1] === outer.at(-1)[1]
        ? outer.slice(0, -1)
        : outer;
    const simplified = simplify(open, TOLERANCE_DEG);
    const clipped = box ? clipRingToBox(simplified, box) : simplified;
    if (clipped.length < 3 || ringArea(clipped) < 1e-6) continue;
    const flat = [];
    let lastLng = NaN;
    let lastLat = NaN;
    for (const [lng, lat] of clipped) {
      const rl = round(lng);
      const ra = round(lat);
      if (rl === lastLng && ra === lastLat) continue;
      flat.push(rl, ra);
      lastLng = rl;
      lastLat = ra;
    }
    if (flat.length >= 6) rings.push(flat);
  }
  return rings;
}

async function loadIndex(path) {
  if (path) return JSON.parse(readFileSync(path, 'utf8'));
  const response = await fetch(INDEX_URL);
  if (!response.ok) throw new Error(`index download failed: HTTP ${response.status}`);
  return response.json();
}

async function main() {
  const args = process.argv.slice(2);
  const indexArg = args.includes('--index') ? args[args.indexOf('--index') + 1] : null;
  const check = args.includes('--check');

  const index = await loadIndex(indexArg);
  const byPath = new Map();
  for (const feature of index.features) {
    const path = extractPath(feature.properties?.urls?.pbf);
    if (path && feature.geometry) byPath.set(path, feature.geometry);
  }

  const catalog = JSON.parse(readFileSync(CATALOG_PATH, 'utf8')).include;
  const shapes = {};
  const missing = [];
  for (const region of catalog) {
    const geometry = byPath.get(extractPath(region.geofabrik));
    if (!geometry) {
      missing.push(region.id);
      continue;
    }
    const rings = regionShape(geometry, region.bounds);
    if (rings.length === 0) {
      missing.push(region.id);
      continue;
    }
    shapes[region.id] = rings;
  }

  const output = `${JSON.stringify(shapes)}\n`;
  const points = Object.values(shapes).reduce(
    (sum, rings) => sum + rings.reduce((s, r) => s + r.length / 2, 0),
    0,
  );
  console.log(
    `${Object.keys(shapes).length} shapes, ${points} points, ${(output.length / 1024).toFixed(0)} KiB` +
      (missing.length ? `; no polygon (bbox fallback): ${missing.join(', ')}` : ''),
  );

  if (check) {
    const current = existsSync(OUT_PATH) ? readFileSync(OUT_PATH, 'utf8') : '';
    if (current !== output) {
      console.error('regionShapes.json is out of date — run node scripts/build-region-shapes.mjs');
      process.exit(1);
    }
    return;
  }
  writeFileSync(OUT_PATH, output);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
