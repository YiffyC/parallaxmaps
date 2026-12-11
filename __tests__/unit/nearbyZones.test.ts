import {
  buildNearbyZoneLines,
  buildNearbyZoneQuery,
  parseZoneRoadWays,
  type ZoneRoadWay,
} from '../../src/services/speedCameras/nearbyZones';
import { NearbyZoneSession } from '../../src/services/speedCameras/nearbyZoneSession';
import { withTrafficOverlay } from '../../src/services/map/trafficOverlayStyle';

jest.mock('../../src/services/overpassClient', () => ({ overpassFetch: jest.fn() }));
jest.mock('../../src/services/diagnostics/diagnosticsLog', () => ({ logDiagnostic: jest.fn() }));

const M = 1 / 111_320; // ~1 m of latitude in degrees

function length(line: Array<[number, number]>): number {
  let total = 0;
  for (let i = 1; i < line.length; i++) {
    const kx = 111_320 * Math.cos((line[i][1] * Math.PI) / 180);
    total += Math.hypot(
      (line[i][0] - line[i - 1][0]) * kx,
      (line[i][1] - line[i - 1][1]) * 111_320,
    );
  }
  return total;
}

/** A north-south road split into two ways at lat 46 + 1000 m. */
const northSouth: ZoneRoadWay[] = [
  {
    highway: 'primary',
    maxspeedKmh: 80,
    coords: [
      [3, 46],
      [3, 46 + 1000 * M],
    ],
  },
  {
    highway: 'primary',
    maxspeedKmh: 80,
    coords: [
      [3, 46 + 1000 * M],
      [3, 46 + 3000 * M],
    ],
  },
];

describe('buildNearbyZoneQuery', () => {
  it('asks for cameras around the point and the roads near them', () => {
    const q = buildNearbyZoneQuery(46.123456, 3.5, 4000);
    expect(q).toContain('node["highway"="speed_camera"](around:4000,46.12346,3.50000)->.c');
    expect(q).toContain('way(around.c:2000)');
    expect(q).toContain('out tags geom');
  });
});

describe('parseZoneRoadWays', () => {
  it('keeps ways with geometry and parses the limit', () => {
    const ways = parseZoneRoadWays({
      elements: [
        { type: 'node', id: 1, lat: 46, lon: 3 },
        {
          type: 'way',
          tags: { highway: 'primary', maxspeed: 'FR:rural' },
          geometry: [
            { lat: 46, lon: 3 },
            { lat: 46.01, lon: 3 },
          ],
        },
        { type: 'way', tags: { highway: 'primary' }, geometry: [{ lat: 46, lon: 3 }] },
      ],
    });
    expect(ways).toEqual([
      {
        highway: 'primary',
        maxspeedKmh: 80,
        coords: [
          [3, 46],
          [3, 46.01],
        ],
      },
    ]);
  });

  it('returns [] for malformed input', () => {
    expect(parseZoneRoadWays(null)).toEqual([]);
    expect(parseZoneRoadWays({ elements: 'x' })).toEqual([]);
  });
});

describe('buildNearbyZoneLines', () => {
  it('traces a full-length zone across a way split', () => {
    const camera = { id: 'node/42', lat: 46 + 900 * M, lng: 3, maxspeedKmh: 80 };
    const [line] = buildNearbyZoneLines([camera], northSouth);
    expect(length(line)).toBeGreaterThan(1990);
    expect(length(line)).toBeLessThan(2010);
    // Runs along the road.
    expect(line.every(([lng]) => Math.abs(lng - 3) < 1e-9)).toBe(true);
  });

  it('stops at a road end (shorter than the zone, never off the road)', () => {
    const camera = { id: 'node/42', lat: 46 + 50 * M, lng: 3, maxspeedKmh: 80 };
    const [line] = buildNearbyZoneLines([camera], northSouth);
    expect(length(line)).toBeLessThan(2000);
    expect(Math.min(...line.map(([, lat]) => lat))).toBeGreaterThanOrEqual(46);
  });

  it('does not turn onto a crossing road', () => {
    const crossing: ZoneRoadWay = {
      highway: 'primary',
      maxspeedKmh: 80,
      coords: [
        [3, 46 + 3000 * M],
        [3 + 0.05, 46 + 3000 * M],
      ],
    };
    const camera = { id: 'node/42', lat: 46 + 2900 * M, lng: 3, maxspeedKmh: 80 };
    const [line] = buildNearbyZoneLines([camera], [...northSouth, crossing]);
    expect(line.every(([lng]) => Math.abs(lng - 3) < 1e-9)).toBe(true);
  });

  it('skips a camera off every road', () => {
    const camera = { id: 'node/1', lat: 46 + 500 * M, lng: 3.01, maxspeedKmh: 80 };
    expect(buildNearbyZoneLines([camera], northSouth)).toEqual([]);
  });

  it('uses the road limit for the zone length when the camera has none', () => {
    const urban: ZoneRoadWay[] = [
      {
        highway: 'residential',
        maxspeedKmh: 50,
        coords: [
          [3, 46],
          [3, 46 + 2000 * M],
        ],
      },
    ];
    const camera = { id: 'node/7', lat: 46 + 1000 * M, lng: 3, maxspeedKmh: null };
    const [line] = buildNearbyZoneLines([camera], urban);
    expect(length(line)).toBeGreaterThan(295);
    expect(length(line)).toBeLessThan(305);
  });
});

describe('NearbyZoneSession', () => {
  const flush = () => new Promise((resolve) => setImmediate(resolve));
  const payload = {
    elements: [
      { type: 'node', id: 42, lat: 46 + 900 * M, lon: 3, tags: { maxspeed: '80' } },
      ...northSouth.map((w) => ({
        type: 'way',
        tags: { highway: w.highway, maxspeed: '80' },
        geometry: w.coords.map(([lon, lat]) => ({ lat, lon })),
      })),
    ],
  };

  it('fetches once per area and publishes the lines', async () => {
    const fetch = jest.fn().mockResolvedValue(payload);
    const session = new NearbyZoneSession(
      fetch,
      () => 0,
      () => true,
    );
    const listener = jest.fn();
    session.subscribe(listener);
    session.update(46, 3);
    session.update(46, 3);
    await flush();
    session.update(46 + 1000 * M, 3);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(session.getLines()).toHaveLength(1);
    session.update(46 + 3000 * M, 3);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('waits before retrying a failed fetch', async () => {
    let now = 0;
    const fetch = jest.fn().mockRejectedValue(new Error('502'));
    const session = new NearbyZoneSession(
      fetch,
      () => now,
      () => true,
    );
    session.update(46, 3);
    await flush();
    await flush();
    session.update(46, 3);
    expect(fetch).toHaveBeenCalledTimes(1);
    now = 61_000;
    session.update(46, 3);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('fetches nothing and clears when the setting is off', async () => {
    let enabled = true;
    const fetch = jest.fn().mockResolvedValue(payload);
    const session = new NearbyZoneSession(
      fetch,
      () => 0,
      () => enabled,
    );
    session.update(46, 3);
    await flush();
    enabled = false;
    session.update(46, 3);
    expect(session.getLines()).toEqual([]);
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});

describe('withTrafficOverlay', () => {
  const style = JSON.stringify({
    version: 8,
    sources: { base: { type: 'vector' } },
    layers: [
      { id: 'bg', type: 'background' },
      { id: 'roads', type: 'line' },
      { id: 'labels', type: 'symbol' },
    ],
  });

  it('inserts the raster under the first label layer', () => {
    const out = JSON.parse(withTrafficOverlay(style, 'http://127.0.0.1:1/t/{z}/{x}/{y}.png'));
    expect(out.layers.map((l: { id: string }) => l.id)).toEqual([
      'bg',
      'roads',
      'polaris-traffic-congestion-layer',
      'labels',
    ]);
    expect(out.sources['polaris-traffic-congestion'].tiles).toEqual([
      'http://127.0.0.1:1/t/{z}/{x}/{y}.png',
    ]);
  });

  it('is a no-op without a template, on bad JSON, or when already applied', () => {
    expect(withTrafficOverlay(style, null)).toBe(style);
    expect(withTrafficOverlay('nope', 'x')).toBe('nope');
    const once = withTrafficOverlay(style, 'x');
    expect(withTrafficOverlay(once, 'x')).toBe(once);
  });
});

describe('NearbyZoneSession during a trip', () => {
  it('sends no request while navigating (the trip has its own zone session)', () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { NearbyZoneSession } = require('../../src/services/speedCameras/nearbyZoneSession');
    const fetchZones = jest.fn().mockResolvedValue({ elements: [] });
    let navigating = true;
    const session = new NearbyZoneSession(
      fetchZones,
      () => 0,
      () => true,
      () => navigating,
    );
    session.update(46.99, 3.159);
    expect(fetchZones).not.toHaveBeenCalled();
    navigating = false;
    session.update(46.99, 3.159);
    expect(fetchZones).toHaveBeenCalledTimes(1);
  });
});
