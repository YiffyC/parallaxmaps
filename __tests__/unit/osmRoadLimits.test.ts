jest.mock('../../src/services/diagnostics/diagnosticsLog', () => ({ logDiagnostic: jest.fn() }));
jest.mock('../../src/services/overpassClient', () => ({ overpassFetch: jest.fn() }));

import {
  buildRoadLimitProfile,
  buildRoadLimitQuery,
  parseRoadLimitWays,
  parseRoadMaxspeedKmh,
  roadLimitAt,
  roadLimitNear,
  PROFILE_STEP_METERS,
} from '../../src/services/speedLimits/osmRoadLimits';
import { NearbyRoadLimit } from '../../src/services/speedLimits/nearbyRoadLimit';

// ~2.2 km straight route east along the equator (1e-3° ≈ 111 m).
const ROUTE: [number, number][] = Array.from({ length: 21 }, (_, i) => [i * 0.001, 0]);
const way = (kmh: string, coords: [number, number][]) => ({
  type: 'way',
  tags: { highway: 'primary', maxspeed: kmh },
  geometry: coords.map(([lon, lat]) => ({ lat, lon })),
});

describe('parseRoadMaxspeedKmh', () => {
  it('reads numbers, mph and French implicit limits', () => {
    expect(parseRoadMaxspeedKmh('90')).toBe(90);
    expect(parseRoadMaxspeedKmh('50 km/h')).toBe(50);
    expect(parseRoadMaxspeedKmh('30 mph')).toBeCloseTo(48.28, 1);
    expect(parseRoadMaxspeedKmh('FR:rural')).toBe(80);
    expect(parseRoadMaxspeedKmh('FR:urban')).toBe(50);
  });

  it('rejects unknown, symbolic and absurd values', () => {
    expect(parseRoadMaxspeedKmh(undefined)).toBeNull();
    expect(parseRoadMaxspeedKmh('none')).toBeNull();
    expect(parseRoadMaxspeedKmh('walk')).toBeNull();
    expect(parseRoadMaxspeedKmh('0')).toBeNull();
    expect(parseRoadMaxspeedKmh('999')).toBeNull();
  });
});

describe('buildRoadLimitQuery / parseRoadLimitWays', () => {
  it('queries tagged ways around the corridor with their geometry', () => {
    const q = buildRoadLimitQuery([
      [3.1, 46.9],
      [3.2, 47],
    ]);
    expect(q).toContain('way["highway"]["maxspeed"](around:25,46.90000,3.10000,47.00000,3.20000)');
    expect(q).toContain('out tags geom;');
  });

  it('keeps ways with a usable limit and two vertices', () => {
    const ways = parseRoadLimitWays({
      elements: [
        way('70', [
          [0, 0],
          [0.001, 0],
        ]),
        way('none', [
          [0, 0],
          [0.001, 0],
        ]),
        way('50', [[0, 0]]),
      ],
    });
    expect(ways).toEqual([
      {
        maxspeedKmh: 70,
        coords: [
          [0, 0],
          [0.001, 0],
        ],
      },
    ]);
    expect(parseRoadLimitWays(null)).toEqual([]);
    expect(parseRoadLimitWays({ elements: 'x' })).toEqual([]);
  });
});

describe('buildRoadLimitProfile', () => {
  const ways = parseRoadLimitWays({
    elements: [
      // The route itself: 90 for the first half, 50 for the second.
      way('90', [
        [0, 0.00002],
        [0.01, 0.00002],
      ]),
      way('50', [
        [0.01, 0.00002],
        [0.02, 0.00002],
      ]),
      // A 30 km/h road crossing the route at ~550 m.
      way('30', [
        [0.005, -0.001],
        [0.005, 0.001],
      ]),
    ],
  });
  const profile = buildRoadLimitProfile(ROUTE, ways);

  it('follows the road the route runs along, ignoring crossing roads', () => {
    expect(roadLimitAt(profile, 300)).toBe(90);
    expect(roadLimitAt(profile, 556)).toBe(90);
    expect(roadLimitAt(profile, 1_800)).toBe(50);
  });

  it('is unknown where no tagged way runs along the route', () => {
    const partial = buildRoadLimitProfile(ROUTE, ways.slice(1));
    expect(roadLimitAt(partial, 300)).toBeNull();
    expect(roadLimitAt(partial, 1_800)).toBe(50);
  });

  it('handles out-of-range and degenerate input', () => {
    expect(roadLimitAt(profile, -100)).toBeNull();
    expect(roadLimitAt(profile, 1e9)).toBeNull();
    expect(roadLimitAt(profile, Number.NaN)).toBeNull();
    expect(buildRoadLimitProfile([[0, 0]], ways)).toHaveLength(0);
    expect(profile.length).toBe(Math.floor(2_226 / PROFILE_STEP_METERS) + 1);
  });
});

describe('roadLimitNear (no-trip driving)', () => {
  const ways = parseRoadLimitWays({
    elements: [
      way('80', [
        [0, 0],
        [0.01, 0],
      ]),
      way('30', [
        [0.005, -0.001],
        [0.005, 0.001],
      ]),
    ],
  });

  it('picks the road along the heading, not the crossing one', () => {
    expect(roadLimitNear(ways, [0.005, 0.00005], 90)).toBe(80);
    expect(roadLimitNear(ways, [0.005, 0.00005], 0)).toBe(30);
  });

  it('takes the nearest road when the course is unknown, null when far', () => {
    expect(roadLimitNear(ways, [0.002, 0.00005], null)).toBe(80);
    expect(roadLimitNear(ways, [0.002, 0.01], null)).toBeNull();
  });
});

describe('NearbyRoadLimit', () => {
  const payload = {
    elements: [
      way('80', [
        [0, 0],
        [0.05, 0],
      ]),
    ],
  };

  // Overpass is the fallback: it only runs once the Valhalla trace missed.
  const failingTrace = () => jest.fn().mockRejectedValue(new Error('valhalla down'));
  const flush = () => new Promise((resolve) => setImmediate(resolve));

  it('fetches once around the car, then answers locally until it moves away', async () => {
    const fetchWays = jest.fn().mockResolvedValue(payload);
    const nearby = new NearbyRoadLimit(fetchWays, () => 0, failingTrace());
    nearby.update(0, 0.0005, 90);
    expect(nearby.update(0, 0.001, 90)).toBeNull(); // trace in flight
    await flush();
    expect(fetchWays).not.toHaveBeenCalled();
    expect(nearby.update(0, 0.001, 90)).toBeNull(); // trace missed: Overpass
    await flush();
    expect(nearby.update(0, 0.002, 90)).toBe(80);
    expect(nearby.update(0, 0.009, 90)).toBe(80); // ~1 km: same area
    expect(fetchWays).toHaveBeenCalledTimes(1);
    expect(fetchWays.mock.calls[0][0]).toContain('(around:2000,0.00000,0.00100)');
    nearby.update(0, 0.02, 90); // ~2.1 km away: refetch
    expect(fetchWays).toHaveBeenCalledTimes(2);
  });

  it('waits before retrying a failed fetch', async () => {
    let now = 0;
    const fetchWays = jest.fn().mockRejectedValue(new Error('busy'));
    const nearby = new NearbyRoadLimit(fetchWays, () => now, failingTrace());
    nearby.update(0, 0, 90);
    nearby.update(0, 0.001, 90);
    await flush();
    nearby.update(0, 0.001, 90);
    await flush();
    nearby.update(0, 0.001, 90);
    expect(fetchWays).toHaveBeenCalledTimes(1);
    now = 61_000;
    nearby.update(0, 0, 90);
    expect(fetchWays).toHaveBeenCalledTimes(2);
  });
});
