/**
 * Pack bounds must cover the region they are named after.
 *
 * A pack build clips its tiles and places to the catalog bounds. Those bounds
 * were typed by hand and were too tight: Bourgogne started at 3.4° E and Centre
 * stopped at 3.2° E, so Nevers (3.16° E, Nièvre, Bourgogne) was in no pack at
 * all. They now come from Geofabrik's extract polygons
 * (scripts/sync-geofabrik-bounds.mjs); these towns sit near the edges the old
 * bounds cut off.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

interface Entry {
  id: string;
  bbox: string;
  bounds: { minLat: number; maxLat: number; minLng: number; maxLng: number };
}

const entries: Entry[] = JSON.parse(
  readFileSync(resolve(__dirname, '../../scripts/regions.json'), 'utf8'),
).include;
const byId = new Map(entries.map((e) => [e.id, e]));

// [pack id, town, lat, lng] — every one of these was outside its pack before.
const TOWNS: Array<[string, string, number, number]> = [
  ['europe-france-bourgogne', 'Nevers', 46.99, 3.159],
  ['europe-france-bourgogne', 'Cosne-Cours-sur-Loire', 47.411, 2.925],
  ['europe-france-lorraine', 'Bar-le-Duc', 48.773, 5.16],
  ['europe-france-rhone-alpes', 'Roanne', 46.036, 4.068],
  ['europe-france-midi-pyrenees', 'Tarbes', 43.233, 0.078],
  ['europe-france-franche-comte', 'Dole', 47.093, 5.49],
  ['europe-france-ile-de-france', 'Provins', 48.56, 3.299],
  ['europe-france-centre', 'Dreux', 48.737, 1.366],
  ['europe-portugal', 'Ponta Delgada (Azores)', 37.741, -25.668],
];

describe('pack bounds coverage', () => {
  it.each(TOWNS)('%s contains %s', (id, _town, lat, lng) => {
    const entry = byId.get(id);
    expect(entry).toBeDefined();
    const b = entry!.bounds;
    expect(lat).toBeGreaterThanOrEqual(b.minLat);
    expect(lat).toBeLessThanOrEqual(b.maxLat);
    expect(lng).toBeGreaterThanOrEqual(b.minLng);
    expect(lng).toBeLessThanOrEqual(b.maxLng);
  });

  it('keeps bbox (what the build clips to) equal to bounds', () => {
    for (const e of entries) {
      const [w, s, east, n] = e.bbox.split(',').map(Number);
      expect([w, s, east, n]).toEqual([
        e.bounds.minLng,
        e.bounds.minLat,
        e.bounds.maxLng,
        e.bounds.maxLat,
      ]);
    }
  });

  it('never stores an inverted box', () => {
    for (const e of entries) {
      expect(e.bounds.minLng).toBeLessThan(e.bounds.maxLng);
      expect(e.bounds.minLat).toBeLessThan(e.bounds.maxLat);
    }
  });
});
