jest.mock('../../src/services/diagnostics/diagnosticsLog', () => ({ logDiagnostic: jest.fn() }));
jest.mock('../../src/services/overpassClient', () => ({ overpassFetch: jest.fn() }));
// Packs that predate camera indexing: every region falls back to Overpass.
jest.mock('../../src/services/database/init', () => ({
  getDatabase: async () => ({ getFirstAsync: async () => ({ n: 0 }), getAllAsync: async () => [] }),
}));

// In-memory file system behind the legacy expo-file-system API.
const mockFiles = new Map<string, string>();
jest.mock('expo-file-system/legacy', () => ({
  documentDirectory: '/docs/',
  getInfoAsync: jest.fn(async (path: string) => ({
    exists: [...mockFiles.keys()].some((k) => k === path || k.startsWith(path)),
  })),
  readDirectoryAsync: jest.fn(async (dir: string) =>
    [...mockFiles.keys()].filter((k) => k.startsWith(dir)).map((k) => k.slice(dir.length)),
  ),
  readAsStringAsync: jest.fn(async (path: string) => {
    const value = mockFiles.get(path);
    if (value === undefined) throw new Error('missing');
    return value;
  }),
  writeAsStringAsync: jest.fn(async (path: string, value: string) => {
    mockFiles.set(path, value);
  }),
  makeDirectoryAsync: jest.fn(async () => undefined),
  deleteAsync: jest.fn(async (path: string) => {
    for (const key of [...mockFiles.keys()]) if (key.startsWith(path)) mockFiles.delete(key);
  }),
}));

import {
  COUNTRY_BOUNDS,
  COUNTRY_TILE_LAT_DEG,
  COUNTRY_TILE_LNG_DEG,
  downloadCountryCameras,
  homeCountryCode,
  countryForBounds,
  countryForRegion,
  tileBounds,
  __resetOfflineCameraStore,
  buildRegionCameraQuery,
  camerasNearSamples,
  deleteAllOfflineCameras,
  deleteRegionCameras,
  downloadCamerasForRegions,
  downloadRegionCameras,
  listOfflineCameraPacks,
  loadOfflineCameraPacks,
  packCovers,
  type OfflineCameraPack,
} from '../../src/services/speedCameras/offlineCameraStore';
import { SpeedCameraCorridorCache } from '../../src/services/speedCameras/cameraFetcher';

const nievre = {
  id: 'fr-nievre',
  name: 'Nièvre',
  bounds: { minLat: 46.6, maxLat: 47.6, minLng: 2.8, maxLng: 4.2 },
};

function overpassPayload(cameras: Array<{ id: number; lat: number; lon: number }>) {
  return {
    elements: cameras.map((c) => ({
      type: 'node',
      id: c.id,
      lat: c.lat,
      lon: c.lon,
      tags: { highway: 'speed_camera', maxspeed: '80' },
    })),
  };
}

// Straight route east along a latitude, one vertex every 0.001°.
function route(lat: number, fromLng: number, toLng: number): [number, number][] {
  const coords: [number, number][] = [];
  for (let lng = fromLng; lng <= toLng + 1e-9; lng += 0.001) coords.push([lng, lat]);
  return coords;
}

beforeEach(() => {
  mockFiles.clear();
  __resetOfflineCameraStore();
});

describe('buildRegionCameraQuery', () => {
  it('asks for every speed camera node in the bounding box (south,west,north,east)', () => {
    expect(buildRegionCameraQuery(nievre.bounds)).toBe(
      '[out:json][timeout:90];node["highway"="speed_camera"](46.60000,2.80000,47.60000,4.20000);out body;',
    );
  });
});

describe('packCovers', () => {
  const pack: OfflineCameraPack = {
    regionId: 'r',
    regionName: 'R',
    bounds: nievre.bounds,
    fetchedAt: 0,
    cameras: [],
  };
  it('is true inside the bounds, edges included', () => {
    expect(packCovers(pack, [3.16, 46.99])).toBe(true);
    expect(packCovers(pack, [2.8, 46.6])).toBe(true);
  });
  it('is false outside', () => {
    expect(packCovers(pack, [2.35, 48.85])).toBe(false);
  });
});

describe('camerasNearSamples', () => {
  const pack: OfflineCameraPack = {
    regionId: 'r',
    regionName: 'R',
    bounds: nievre.bounds,
    fetchedAt: 0,
    cameras: [
      { id: 'near', lat: 47.0005, lng: 3.2, maxspeedKmh: 80 },
      { id: 'far', lat: 47.2, lng: 3.2, maxspeedKmh: 80 },
    ],
  };
  it('keeps only cameras within the radius of a sample', () => {
    const found = camerasNearSamples([pack], [[3.2, 47.0]], 250);
    expect(found.map((c) => c.id)).toEqual(['near']);
  });
  it('returns nothing for no samples', () => {
    expect(camerasNearSamples([pack], [], 250)).toEqual([]);
  });
  it('lists a camera present in two overlapping packs once', () => {
    expect(camerasNearSamples([pack, pack], [[3.2, 47.0]], 250)).toHaveLength(1);
  });
});

describe('file-backed store', () => {
  it('downloads, stores and lists a region pack', async () => {
    const query = jest.fn().mockResolvedValue(
      overpassPayload([
        { id: 1, lat: 47.0, lon: 3.2 },
        { id: 2, lat: 47.1, lon: 3.3 },
      ]),
    );
    const summary = await downloadRegionCameras(nievre, query);

    expect(query).toHaveBeenCalledWith(buildRegionCameraQuery(nievre.bounds));
    expect(summary.cameraCount).toBe(2);
    expect(summary.sizeBytes).toBeGreaterThan(0);
    expect([...mockFiles.keys()]).toEqual(['/docs/speed-cameras/fr-nievre.json']);

    // A fresh process reads it back from disk.
    __resetOfflineCameraStore();
    const listed = await listOfflineCameraPacks();
    expect(listed).toEqual([expect.objectContaining({ regionId: 'fr-nievre', cameraCount: 2 })]);
  });

  it('keeps the previous pack and throws when Overpass fails', async () => {
    await downloadRegionCameras(
      nievre,
      jest.fn().mockResolvedValue(overpassPayload([{ id: 1, lat: 47, lon: 3.2 }])),
    );
    await expect(
      downloadRegionCameras(nievre, jest.fn().mockRejectedValue(new Error('cooling down'))),
    ).rejects.toThrow('cooling down');
    expect((await listOfflineCameraPacks())[0].cameraCount).toBe(1);
  });

  it('reads the cameras from the region pack, with no network', async () => {
    const query = jest.fn();
    const summary = await downloadRegionCameras(nievre, query, async () => [
      { id: 'node/7', lat: 47.0, lng: 3.2, maxspeedKmh: 80 },
    ]);
    expect(query).not.toHaveBeenCalled();
    expect(summary.cameraCount).toBe(1);
  });

  it('trusts a pack that indexed cameras and found none', async () => {
    const query = jest.fn();
    const summary = await downloadRegionCameras(nievre, query, async () => []);
    expect(query).not.toHaveBeenCalled();
    expect(summary.cameraCount).toBe(0);
  });

  it('falls back to Overpass when the pack read fails', async () => {
    const query = jest.fn().mockResolvedValue(overpassPayload([{ id: 1, lat: 47, lon: 3.2 }]));
    const summary = await downloadRegionCameras(nievre, query, async () => {
      throw new Error('no such table');
    });
    expect(query).toHaveBeenCalled();
    expect(summary.cameraCount).toBe(1);
  });

  it('ignores a corrupt file', async () => {
    mockFiles.set('/docs/speed-cameras/bad.json', '{not json');
    expect(await loadOfflineCameraPacks()).toEqual([]);
  });

  it('deletes one pack, then all', async () => {
    const query = jest.fn().mockResolvedValue(overpassPayload([]));
    await downloadRegionCameras(nievre, query);
    await downloadRegionCameras({ ...nievre, id: 'fr-cher', name: 'Cher' }, query);

    await deleteRegionCameras('fr-nievre');
    expect((await listOfflineCameraPacks()).map((p) => p.regionId)).toEqual(['fr-cher']);

    await deleteAllOfflineCameras();
    expect(await listOfflineCameraPacks()).toEqual([]);
    expect(mockFiles.size).toBe(0);
  });

  it('counts failures when downloading several regions', async () => {
    const query = jest
      .fn()
      .mockResolvedValueOnce(overpassPayload([]))
      .mockRejectedValueOnce(new Error('timeout'));
    const tally = await downloadCamerasForRegions(
      [nievre, { ...nievre, id: 'fr-cher', name: 'Cher' }],
      query,
    );
    expect(tally).toEqual({ stored: 1, failed: 1 });
  });
});

describe('SpeedCameraCorridorCache with stored packs', () => {
  const pack: OfflineCameraPack = {
    regionId: 'fr-nievre',
    regionName: 'Nièvre',
    bounds: nievre.bounds,
    fetchedAt: 0,
    cameras: [
      { id: 'on-route', lat: 47.0, lng: 3.25, maxspeedKmh: 80 },
      { id: 'off-route', lat: 47.3, lng: 3.25, maxspeedKmh: 80 },
    ],
  };

  it('answers a route inside a pack with no request', async () => {
    const query = jest.fn();
    const cache = new SpeedCameraCorridorCache(query, () => Promise.resolve([pack]));
    const r = route(47.0, 3.2, 3.3);

    const cameras = await cache.camerasFor(r);

    expect(cameras.map((c) => c.id)).toEqual(['on-route']);
    expect(query).not.toHaveBeenCalled();
    expect(cache.requests).toBe(0);
    expect(cache.offlineSamples).toBeGreaterThan(0);
    expect(cache.coversRoute(r)).toBe(true);
  });

  it('queries Overpass only for the stretch outside the pack', async () => {
    const query = jest.fn().mockResolvedValue(overpassPayload([]));
    const cache = new SpeedCameraCorridorCache(query, () => Promise.resolve([pack]));
    // From inside the Nièvre (lng 4.1) to beyond its east edge (lng 4.3).
    await cache.camerasFor(route(47.0, 4.1, 4.3));

    expect(query).toHaveBeenCalledTimes(1);
    const sentQuery: string = query.mock.calls[0][0];
    const lngs = [...sentQuery.matchAll(/47\.00000,(\d+\.\d+)/g)].map((m) => Number(m[1]));
    expect(Math.min(...lngs)).toBeGreaterThan(4.19);
  });

  it('falls back to Overpass when the pack source fails', async () => {
    const query = jest.fn().mockResolvedValue(overpassPayload([]));
    const cache = new SpeedCameraCorridorCache(query, () => Promise.reject(new Error('disk')));
    await cache.camerasFor(route(47.0, 3.2, 3.3));
    expect(query).toHaveBeenCalledTimes(1);
  });
});

describe('tileBounds', () => {
  it('splits France into a 4 × 4 grid that tiles the box exactly', () => {
    const tiles = tileBounds(COUNTRY_BOUNDS.FR.bounds);
    expect(tiles).toHaveLength(16);
    for (const tile of tiles) {
      expect(tile.maxLat - tile.minLat).toBeLessThanOrEqual(COUNTRY_TILE_LAT_DEG + 1e-9);
      expect(tile.maxLng - tile.minLng).toBeLessThanOrEqual(COUNTRY_TILE_LNG_DEG + 1e-9);
    }
    expect(Math.min(...tiles.map((t) => t.minLat))).toBe(41.3);
    expect(Math.max(...tiles.map((t) => t.maxLng))).toBe(9.6);
  });

  it('keeps a small box in one tile', () => {
    expect(tileBounds(COUNTRY_BOUNDS.LU.bounds)).toEqual([COUNTRY_BOUNDS.LU.bounds]);
  });
});

describe('homeCountryCode', () => {
  it('reads the region of the locale', () => {
    expect(homeCountryCode('fr-FR')).toBe('FR');
    expect(homeCountryCode('fr_BE')).toBe('BE');
  });
  it('is null for a region without a country box, or no region', () => {
    expect(homeCountryCode('en-US')).toBeNull();
    expect(homeCountryCode('fr')).toBeNull();
  });
});

describe('downloadCountryCameras', () => {
  it('fetches every tile, reports progress and covers only the tiles', async () => {
    const query = jest.fn().mockImplementation(async (q: string) =>
      // One camera near Nevers, returned by whichever tile contains it.
      q.includes('(46.20000,2.20000')
        ? overpassPayload([{ id: 1, lat: 47.0, lon: 3.2 }])
        : overpassPayload([]),
    );
    const progress: string[] = [];
    const summary = await downloadCountryCameras(
      'FR',
      (p) => progress.push(`${p.done}/${p.total}`),
      query,
    );

    expect(query).toHaveBeenCalledTimes(16);
    expect(progress[0]).toBe('0/16');
    expect(progress[progress.length - 1]).toBe('16/16');
    expect(summary).toEqual(
      expect.objectContaining({ regionId: 'country-FR', cameraCount: 1, failedTiles: 0 }),
    );
    const [pack] = await loadOfflineCameraPacks();
    expect(packCovers(pack, [3.16, 46.99])).toBe(true);
    expect(packCovers(pack, [12.5, 41.9])).toBe(false); // Rome
  });

  it('keeps the previous data of a tile that fails on refresh', async () => {
    const first = jest.fn().mockResolvedValue(overpassPayload([{ id: 1, lat: 47.0, lon: 3.2 }]));
    await downloadCountryCameras('FR', undefined, first);

    const second = jest.fn().mockImplementation(async (q: string) => {
      if (q.includes('(46.20000,2.20000')) throw new Error('cooling down');
      return overpassPayload([]);
    });
    const summary = await downloadCountryCameras('FR', undefined, second);

    expect(summary.failedTiles).toBe(1);
    expect(summary.cameraCount).toBe(1);
    const [pack] = await loadOfflineCameraPacks();
    expect(pack.tiles).toHaveLength(16);
  });

  it('leaves a first-time failed tile uncovered', async () => {
    const query = jest.fn().mockImplementation(async (q: string) => {
      if (q.includes('(46.20000,2.20000')) throw new Error('timeout');
      return overpassPayload([]);
    });
    const summary = await downloadCountryCameras('FR', undefined, query);
    expect(summary.failedTiles).toBe(1);
    const [pack] = await loadOfflineCameraPacks();
    expect(pack.tiles).toHaveLength(15);
    expect(packCovers(pack, [3.16, 46.99])).toBe(false);
  });

  it('throws and stores nothing when every tile fails', async () => {
    const query = jest.fn().mockRejectedValue(new Error('offline'));
    await expect(downloadCountryCameras('FR', undefined, query)).rejects.toThrow('offline');
    expect(mockFiles.size).toBe(0);
  });

  it('rejects an unknown country', async () => {
    await expect(downloadCountryCameras('ZZ', undefined, jest.fn())).rejects.toThrow('ZZ');
  });
});

describe('countryForBounds', () => {
  it('finds the country of a region', () => {
    // Bourgogne
    expect(countryForBounds({ minLat: 46.15, maxLat: 48.41, minLng: 2.84, maxLng: 5.52 })).toBe(
      'FR',
    );
  });

  it('prefers the smaller country where boxes overlap', () => {
    // Brussels lies inside France's box too.
    expect(countryForBounds({ minLat: 50.8, maxLat: 50.9, minLng: 4.3, maxLng: 4.4 })).toBe('BE');
  });

  it('is null outside every country or without bounds', () => {
    expect(countryForBounds({ minLat: 40.4, maxLat: 41, minLng: -74.3, maxLng: -73.2 })).toBeNull();
    expect(countryForBounds(null)).toBeNull();
  });
});

describe('countryForRegion', () => {
  const bayern = { minLat: 47.27, maxLat: 50.56, minLng: 8.97, maxLng: 13.84 };

  it('reads the country from the pack id', () => {
    // Bayern's centre is inside Austria's box: the id has to win.
    expect(countryForRegion({ id: 'europe-germany-bayern', bounds: bayern })).toBe('DE');
    expect(countryForRegion({ id: 'europe-france-bourgogne' })).toBe('FR');
    expect(countryForRegion({ id: 'de-berlin' })).toBe('DE');
    expect(countryForRegion({ id: 'fr-paris' })).toBe('FR');
  });

  it('falls back to the bounds, and to null', () => {
    expect(
      countryForRegion({
        id: 'custom-area',
        bounds: { minLat: 46.9, maxLat: 47.1, minLng: 3.1, maxLng: 3.2 },
      }),
    ).toBe('FR');
    expect(countryForRegion({ id: 'us-ny-new-york' })).toBeNull();
  });
});
