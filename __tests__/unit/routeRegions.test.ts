/**
 * Packs a route crosses, against the real bundled outlines and catalog.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Region } from '../../src/models/region';
import {
  getRegionShapes,
  pointInRing,
  regionContains,
  regionDownloadBytes,
  regionsForRoute,
  sampleRoute,
} from '../../src/services/regions/routeRegions';

interface CatalogRow {
  id: string;
  name: string;
  bounds: Region['bounds'];
  tilesSizeBytes?: number;
  routingSizeBytes?: number;
  geocodingSizeBytes?: number;
}

const catalog: CatalogRow[] = JSON.parse(
  readFileSync(resolve(__dirname, '../../scripts/regions.json'), 'utf8'),
).include;

function regions(downloaded: string[] = []): Region[] {
  return catalog.map((row) => ({
    id: row.id,
    name: row.name,
    bounds: row.bounds,
    version: '1',
    downloadStatus: downloaded.includes(row.id) ? 'complete' : 'none',
    tilesSizeBytes: row.tilesSizeBytes ?? null,
    routingSizeBytes: row.routingSizeBytes ?? null,
    geocodingSizeBytes: row.geocodingSizeBytes ?? null,
    downloadedAt: null,
    lastUpdated: null,
    driveKey: null,
    geocodingUrl: null,
    placesUrl: null,
    placesSizeBytes: null,
    tileVersion: null,
  }));
}

// Nevers → Dijon → Besançon → Mulhouse → Strasbourg, [lng, lat].
const NEVERS_STRASBOURG: [number, number][] = [
  [3.159, 46.99],
  [5.041, 47.322],
  [6.024, 47.238],
  [7.338, 47.75],
  [7.752, 48.573],
];

describe('regionsForRoute', () => {
  it('offers exactly the regions Nevers → Strasbourg crosses, in route order', () => {
    const { missing } = regionsForRoute(NEVERS_STRASBOURG, regions());
    expect(missing.map((r) => r.id)).toEqual([
      'europe-france-bourgogne',
      'europe-france-franche-comte',
      'europe-france-alsace',
    ]);
  });

  it('does not offer Lorraine, whose bounding box the Mulhouse → Strasbourg leg is inside', () => {
    const lorraine = regions().find((r) => r.id === 'europe-france-lorraine')!;
    // The box test the outlines replace would have matched this point.
    const colmar: [number, number] = [7.36, 48.08];
    expect(colmar[0] >= lorraine.bounds.minLng && colmar[0] <= lorraine.bounds.maxLng).toBe(true);
    expect(colmar[1] >= lorraine.bounds.minLat && colmar[1] <= lorraine.bounds.maxLat).toBe(true);
    expect(regionContains(lorraine, colmar[0], colmar[1], getRegionShapes())).toBe(false);
  });

  it('skips what is already downloaded and reports the covered share', () => {
    const { missing, coveredShare } = regionsForRoute(
      NEVERS_STRASBOURG,
      regions(['europe-france-bourgogne']),
    );
    expect(missing.map((r) => r.id)).toEqual([
      'europe-france-franche-comte',
      'europe-france-alsace',
    ]);
    expect(coveredShare).toBeGreaterThan(0.2);
    expect(coveredShare).toBeLessThan(0.8);
  });

  it('offers nothing when every pack is on the device', () => {
    const all = regions([
      'europe-france-bourgogne',
      'europe-france-franche-comte',
      'europe-france-alsace',
    ]);
    expect(regionsForRoute(NEVERS_STRASBOURG, all)).toEqual({ missing: [], coveredShare: 1 });
  });

  it('prefers the regional pack over a city cut of the same extract', () => {
    // Inside Paris: both fr-paris and Île-de-France contain it.
    const { missing } = regionsForRoute(
      [
        [2.35, 48.85],
        [2.36, 48.86],
      ],
      regions(),
    );
    expect(missing.map((r) => r.id)).toEqual(['europe-france-ile-de-france']);
  });

  it('returns nothing for an empty route or one at sea', () => {
    expect(regionsForRoute([], regions())).toEqual({ missing: [], coveredShare: 1 });
    // Mid-Atlantic, west of the Azores (Portugal's extract covers their waters).
    expect(regionsForRoute([[-45, 45]], regions()).missing).toEqual([]);
  });
});

describe('sampleRoute', () => {
  it('subdivides a long straight segment so no region is skipped', () => {
    // ~111 km due north.
    const samples = sampleRoute([
      [3, 46],
      [3, 47],
    ]);
    expect(samples.length).toBeGreaterThanOrEqual(111);
    expect(samples[0]).toEqual([3, 46]);
    expect(samples[samples.length - 1]).toEqual([3, 47]);
  });

  it('keeps a single point', () => {
    expect(sampleRoute([[3, 46]])).toEqual([[3, 46]]);
  });
});

describe('pointInRing', () => {
  const square = [0, 0, 1, 0, 1, 1, 0, 1];
  it('tells inside from outside', () => {
    expect(pointInRing(square, 0.5, 0.5)).toBe(true);
    expect(pointInRing(square, 1.5, 0.5)).toBe(false);
  });
});

describe('regionDownloadBytes', () => {
  it('adds tiles, routing and addresses when no asset manifest is known', () => {
    const r = regions().find((x) => x.id === 'europe-france-bourgogne')!;
    expect(
      regionDownloadBytes({ ...r, tilesSizeBytes: 1, routingSizeBytes: 2, geocodingSizeBytes: 3 }),
    ).toBe(6);
  });

  it('uses the asset manifest without transit, plus routing', () => {
    const r = regions()[0];
    expect(
      regionDownloadBytes({
        ...r,
        routingSizeBytes: 100,
        assets: [
          { name: 'tiles.pmtiles', url: 'x', sizeBytes: 10 },
          { name: 'transit.sqlite', url: 'x', sizeBytes: 1000 },
        ],
      }),
    ).toBe(110);
  });
});
