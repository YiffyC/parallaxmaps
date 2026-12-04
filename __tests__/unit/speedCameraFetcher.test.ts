jest.mock('../../src/services/diagnostics/diagnosticsLog', () => ({ logDiagnostic: jest.fn() }));
jest.mock('../../src/services/overpassClient', () => ({ overpassFetch: jest.fn() }));

import {
  buildSpeedCameraQuery,
  chunkSamples,
  sampleRoute,
  SpeedCameraCorridorCache,
  MAX_QUERIES_PER_ROUTE,
} from '../../src/services/speedCameras/cameraFetcher';

// Straight route east along the equator, one vertex every 0.001° (~111 m).
function route(fromLng: number, toLng: number): [number, number][] {
  const coords: [number, number][] = [];
  for (let lng = fromLng; lng <= toLng + 1e-9; lng += 0.001) coords.push([lng, 0]);
  return coords;
}

describe('sampleRoute', () => {
  it('samples roughly every 500 m and keeps both ends', () => {
    const coords = route(0, 0.1); // ~11.1 km
    const samples = sampleRoute(coords);
    expect(samples[0]).toBe(coords[0]);
    expect(samples[samples.length - 1]).toBe(coords[coords.length - 1]);
    expect(samples.length).toBeGreaterThanOrEqual(19);
    expect(samples.length).toBeLessThanOrEqual(24);
  });

  it('handles empty and single-point routes', () => {
    expect(sampleRoute([])).toEqual([]);
    expect(sampleRoute([[1, 2]])).toEqual([[1, 2]]);
  });
});

describe('buildSpeedCameraQuery', () => {
  it('queries speed camera nodes around the polyline as lat,lng pairs', () => {
    const query = buildSpeedCameraQuery(
      [
        [2.35, 48.85],
        [2.36, 48.86],
      ],
      250,
    );
    expect(query).toContain('node["highway"="speed_camera"]');
    expect(query).toContain('(around:250,48.85000,2.35000,48.86000,2.36000)');
    expect(query.startsWith('[out:json]')).toBe(true);
  });
});

describe('chunkSamples', () => {
  it('keeps a short run in one chunk', () => {
    const samples = route(0, 0.01);
    expect(chunkSamples(samples, 300)).toEqual([samples]);
  });

  it('splits long runs into chunks that share their boundary point', () => {
    const samples = route(0, 0.05); // 51 points
    const chunks = chunkSamples(samples, 20);
    expect(chunks.every((c) => c.length <= 20)).toBe(true);
    for (let i = 1; i < chunks.length; i++) {
      expect(chunks[i][0]).toBe(chunks[i - 1][chunks[i - 1].length - 1]);
    }
    expect(chunks[chunks.length - 1][chunks[chunks.length - 1].length - 1]).toBe(
      samples[samples.length - 1],
    );
  });

  it('returns a single-point chunk for a single sample', () => {
    expect(chunkSamples([[1, 2]])).toEqual([[[1, 2]]]);
  });
});

describe('SpeedCameraCorridorCache', () => {
  const payload = {
    elements: [{ type: 'node', id: 7, lat: 0, lon: 0.05, tags: { maxspeed: '80' } }],
  };

  it('fetches cameras once and reuses the corridor for a reroute over the same road', async () => {
    const query = jest.fn().mockResolvedValue(payload);
    const cache = new SpeedCameraCorridorCache(query);

    const first = await cache.camerasFor(route(0, 0.1));
    expect(first).toEqual([{ id: 'node/7', lat: 0, lng: 0.05, maxspeedKmh: 80 }]);
    expect(query).toHaveBeenCalledTimes(1);

    // Same road from a later point: fully covered, no new request.
    await cache.camerasFor(route(0.04, 0.1));
    expect(query).toHaveBeenCalledTimes(1);
    expect(cache.requests).toBe(1);
  });

  it('makes a call started during another wait for it instead of querying twice', async () => {
    let release: (value: unknown) => void = () => undefined;
    const query = jest.fn().mockImplementation(() => new Promise((resolve) => (release = resolve)));
    const cache = new SpeedCameraCorridorCache(query);

    const preview = cache.camerasFor(route(0, 0.1));
    const trip = cache.camerasFor(route(0, 0.1));
    for (let i = 0; i < 20 && query.mock.calls.length === 0; i++) await Promise.resolve();
    release(payload);

    expect(await preview).toHaveLength(1);
    expect(await trip).toHaveLength(1);
    expect(query).toHaveBeenCalledTimes(1);
  });

  it('reports whether a route is fully covered', async () => {
    const query = jest.fn().mockRejectedValueOnce(new Error('cooling down'));
    query.mockResolvedValue(payload);
    const cache = new SpeedCameraCorridorCache(query);

    await cache.camerasFor(route(0, 0.1));
    expect(cache.coversRoute(route(0, 0.1))).toBe(false);
    await cache.camerasFor(route(0, 0.1));
    expect(cache.coversRoute(route(0, 0.1))).toBe(true);
  });

  it('queries only the new stretch when the route is extended', async () => {
    const query = jest.fn().mockResolvedValue({ elements: [] });
    const cache = new SpeedCameraCorridorCache(query);
    await cache.camerasFor(route(0, 0.1));
    await cache.camerasFor(route(0, 0.2));
    expect(query).toHaveBeenCalledTimes(2);
    // The second query starts beyond the covered stretch (lng > 0.1).
    const secondQuery: string = query.mock.calls[1][0];
    const firstLng = Number(/around:\d+,[-\d.]+,([-\d.]+)/.exec(secondQuery)![1]);
    expect(firstLng).toBeGreaterThan(0.1);
  });

  it('survives a failed request and retries the stretch next time', async () => {
    const query = jest
      .fn()
      .mockRejectedValueOnce(new Error('all mirrors down'))
      .mockResolvedValueOnce(payload);
    const cache = new SpeedCameraCorridorCache(query);

    await expect(cache.camerasFor(route(0, 0.1))).resolves.toEqual([]);
    const retried = await cache.camerasFor(route(0, 0.1));
    expect(retried).toHaveLength(1);
    expect(query).toHaveBeenCalledTimes(2);
  });

  it(`caps a very long route at ${MAX_QUERIES_PER_ROUTE} requests`, async () => {
    const query = jest.fn().mockResolvedValue({ elements: [] });
    const cache = new SpeedCameraCorridorCache(query);
    // ~2 800 km: well beyond MAX_QUERIES_PER_ROUTE chunks of route.
    const long: [number, number][] = [];
    for (let lng = 0; lng <= 25; lng += 0.004) long.push([lng, 0]);
    await cache.camerasFor(long);
    expect(query).toHaveBeenCalledTimes(MAX_QUERIES_PER_ROUTE);
  });

  it('forgets everything on reset', async () => {
    const query = jest.fn().mockResolvedValue(payload);
    const cache = new SpeedCameraCorridorCache(query);
    await cache.camerasFor(route(0, 0.1));
    cache.reset();
    expect(cache.requests).toBe(0);
    await cache.camerasFor(route(0, 0.1));
    expect(query).toHaveBeenCalledTimes(2);
  });
});
