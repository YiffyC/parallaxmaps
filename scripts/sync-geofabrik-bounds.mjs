#!/usr/bin/env node
/**
 * sync-geofabrik-bounds.mjs — set every `bounds` in
 * `src/constants/geofabrikCatalog.ts` from Geofabrik's own extract polygons.
 *
 * The tree's bounds were typed by hand at 0.1° and were often too tight. That
 * matters because a pack build clips its tiles (and Overture places) to these
 * bounds: Bourgogne started at 3.4° E while the region starts at 2.84° E, so no
 * pack held Nevers. 282 of 357 generated regions were clipped by more than
 * 0.1° somewhere.
 *
 * Bounds are the bounding box of the extract's polygon (Geofabrik's
 * `index-v1.json`), rounded outwards to 0.01°. A polygon that crosses the
 * antimeridian (Alaska, New Zealand, Fiji…) has no usable min/max box in the
 * app's `minLng < maxLng` form: those keep their hand-written bounds, and are
 * listed.
 *
 * Usage:
 *   node scripts/sync-geofabrik-bounds.mjs [--index path/to/index-v1.json] [--check]
 *   then: node scripts/generate-pack-catalog.mjs
 *
 * Without --index the index is downloaded from download.geofabrik.de.
 * --check exits 1 when a bound would change, writing nothing.
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { geofabrikUrl } from './generate-pack-catalog.mjs';

const TREE_PATH = resolve('src/constants/geofabrikCatalog.ts');
const INDEX_URL = 'https://download.geofabrik.de/index-v1.json';

const floor2 = (n) => Math.floor(n * 100 + 1e-9) / 100;
const ceil2 = (n) => Math.ceil(n * 100 - 1e-9) / 100;

/** Polygon bbox, or null when it crosses the antimeridian. */
export function polygonBounds(geometry) {
  const lngs = [];
  const lats = [];
  const walk = (c) => {
    if (typeof c[0] === 'number') {
      lngs.push(c[0]);
      lats.push(c[1]);
    } else {
      for (const x of c) walk(x);
    }
  };
  walk(geometry.coordinates);
  if (lngs.length === 0) return null;
  const minLng = Math.min(...lngs);
  const maxLng = Math.max(...lngs);
  // A box wider than a hemisphere is an antimeridian polygon (or a world one):
  // the plain box would wrap most of the globe.
  if (maxLng - minLng > 180) return null;
  return {
    minLat: floor2(Math.min(...lats)),
    maxLat: ceil2(Math.max(...lats)),
    minLng: floor2(minLng),
    maxLng: ceil2(maxLng),
  };
}

/** Geofabrik pbf URL → polygon bounds (null for antimeridian polygons). */
export function boundsByUrl(index) {
  const out = new Map();
  for (const feature of index.features ?? []) {
    const url = feature?.properties?.urls?.pbf;
    if (url && feature.geometry) out.set(url, polygonBounds(feature.geometry));
  }
  return out;
}

const BOUNDS_LINE =
  /^(\s*)bounds: \{ minLat: [-0-9.]+, maxLat: [-0-9.]+, minLng: [-0-9.]+, maxLng: [-0-9.]+ \},$/;

/** Rewrites the tree source; returns { source, changed, kept, unmatched }. */
export function syncTreeSource(source, byUrl) {
  const lines = source.split('\n');
  const changed = [];
  const kept = [];
  const unmatched = [];
  let path = null;
  for (let i = 0; i < lines.length; i++) {
    const pathMatch = /^\s*path: '([^']+)',$/.exec(lines[i]);
    if (pathMatch) {
      path = pathMatch[1];
      continue;
    }
    const boundsMatch = BOUNDS_LINE.exec(lines[i]);
    if (!boundsMatch || !path) continue;
    const url = geofabrikUrl(path);
    if (!byUrl.has(url)) {
      unmatched.push(path);
    } else {
      const b = byUrl.get(url);
      if (!b) {
        kept.push(path);
      } else {
        const next = `${boundsMatch[1]}bounds: { minLat: ${b.minLat}, maxLat: ${b.maxLat}, minLng: ${b.minLng}, maxLng: ${b.maxLng} },`;
        if (next !== lines[i]) {
          lines[i] = next;
          changed.push(path);
        }
      }
    }
    path = null;
  }
  return { source: lines.join('\n'), changed, kept, unmatched };
}

async function main() {
  const args = process.argv.slice(2);
  const check = args.includes('--check');
  const indexArg = args.indexOf('--index');
  const index =
    indexArg >= 0
      ? JSON.parse(readFileSync(args[indexArg + 1], 'utf8'))
      : await (await fetch(INDEX_URL)).json();

  const source = readFileSync(TREE_PATH, 'utf8');
  const result = syncTreeSource(source, boundsByUrl(index));
  console.log(`bounds changed: ${result.changed.length}`);
  if (result.kept.length) {
    console.log(`antimeridian, kept as written: ${result.kept.join(', ')}`);
  }
  if (result.unmatched.length) {
    console.log(`no Geofabrik extract for: ${result.unmatched.join(', ')}`);
  }
  if (check) {
    process.exit(result.changed.length > 0 ? 1 : 0);
  }
  writeFileSync(TREE_PATH, result.source);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
