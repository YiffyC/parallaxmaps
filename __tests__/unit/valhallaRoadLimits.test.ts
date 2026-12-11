import {
  TRACE_ENDPOINTS,
  applyTraceEdges,
  edgesFromDevice,
  emptyProfile,
  fetchTraceEdges,
  parseTraceEdges,
  splitRouteForTrace,
  throughPoints,
} from '../../src/services/speedLimits/valhallaRoadLimits';

// 0.001° of longitude at the equator ≈ 111.32 m.
const line = (n: number): [number, number][] => Array.from({ length: n }, (_, i) => [i * 0.001, 0]);

describe('splitRouteForTrace', () => {
  it('keeps a short route in one chunk', () => {
    const [chunk, ...rest] = splitRouteForTrace(line(11));
    expect(rest).toHaveLength(0);
    expect(chunk.startMeters).toBe(0);
    expect(chunk.lengthMeters).toBeCloseTo(1113.2, 0);
    expect(chunk.coords).toHaveLength(11);
  });

  it('splits at the limit, sharing the joint vertex and chaining distances', () => {
    const chunks = splitRouteForTrace(line(21), 1000);
    expect(chunks.length).toBeGreaterThan(1);
    for (let i = 1; i < chunks.length; i++) {
      const prev = chunks[i - 1];
      expect(chunks[i].coords[0]).toEqual(prev.coords[prev.coords.length - 1]);
      expect(chunks[i].startMeters).toBeCloseTo(prev.startMeters + prev.lengthMeters, 6);
    }
  });

  it('returns nothing for a degenerate route', () => {
    expect(splitRouteForTrace([])).toEqual([]);
    expect(splitRouteForTrace([[0, 0]])).toEqual([]);
  });
});

describe('parseTraceEdges', () => {
  it('reads km lengths and limits, null when missing or absurd', () => {
    expect(
      parseTraceEdges({
        edges: [
          { length: 0.1, speed_limit: 50 },
          { length: 0.2 },
          { length: 0.05, speed_limit: 0 },
          { length: 0.05, speed_limit: 999 },
        ],
      }),
    ).toEqual([
      { lengthMeters: 100, speedLimitKmh: 50 },
      { lengthMeters: 200, speedLimitKmh: null },
      { lengthMeters: 50, speedLimitKmh: null },
      { lengthMeters: 50, speedLimitKmh: null },
    ]);
  });

  it('returns [] for malformed payloads', () => {
    expect(parseTraceEdges(null)).toEqual([]);
    expect(parseTraceEdges({ error: 'x' })).toEqual([]);
    expect(parseTraceEdges({ edges: [{ length: 'a' }] })).toEqual([]);
  });
});

describe('applyTraceEdges', () => {
  it('fills the profile, scaled to the chunk length, leaving unknown edges NaN', () => {
    const chunk = { coords: line(2), startMeters: 0, lengthMeters: 100 };
    const profile = emptyProfile(100);
    // Snapped edges add up to 200 m: each is scaled to half the chunk.
    applyTraceEdges(profile, chunk, [
      { lengthMeters: 100, speedLimitKmh: 30 },
      { lengthMeters: 100, speedLimitKmh: null },
    ]);
    expect(Array.from(profile.slice(0, 3))).toEqual([30, 30, 30]);
    expect(Number.isNaN(profile[3])).toBe(true);
    expect(Number.isNaN(profile[4])).toBe(true);
  });

  it('ignores empty edges', () => {
    const profile = emptyProfile(50);
    applyTraceEdges(profile, { coords: line(2), startMeters: 0, lengthMeters: 50 }, []);
    expect(Array.from(profile).every(Number.isNaN)).toBe(true);
  });
});

describe('fetchTraceEdges', () => {
  const chunk = { coords: line(3), startMeters: 0, lengthMeters: 222 };
  const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => body }) as Response;

  it('posts the shape to the first instance', async () => {
    const fetchImpl = jest
      .fn()
      .mockResolvedValue(ok({ edges: [{ length: 0.2, speed_limit: 80 }] }));
    await expect(fetchTraceEdges(chunk, fetchImpl)).resolves.toEqual([
      { lengthMeters: 200, speedLimitKmh: 80 },
    ]);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe(TRACE_ENDPOINTS[0]);
    const body = JSON.parse(init.body);
    expect(body.shape[1]).toEqual({ lat: 0, lon: 0.001 });
    expect(body.filters.attributes).toContain('edge.speed_limit');
  });

  it('tries the second instance when the first fails', async () => {
    const fetchImpl = jest
      .fn()
      .mockResolvedValueOnce({ ok: false, status: 503 } as Response)
      .mockResolvedValueOnce(ok({ edges: [{ length: 0.1, speed_limit: 50 }] }));
    await expect(fetchTraceEdges(chunk, fetchImpl)).resolves.toHaveLength(1);
    expect(fetchImpl.mock.calls[1][0]).toBe(TRACE_ENDPOINTS[1]);
  });

  it('throws when every instance fails or returns no edges', async () => {
    const fetchImpl = jest
      .fn()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(ok({ edges: [] }));
    await expect(fetchTraceEdges(chunk, fetchImpl)).rejects.toThrow('no edges');
  });
});

describe('throughPoints', () => {
  it('keeps both ends and one vertex per spacing', () => {
    // 21 vertices ≈ 2.2 km: ends + one point around each 1 km.
    const pts = throughPoints(line(21), 1000);
    expect(pts[0]).toEqual({ lat: 0, lng: 0 });
    expect(pts[pts.length - 1]).toEqual({ lat: 0, lng: 0.02 });
    expect(pts.length).toBe(4);
  });

  it('widens the spacing to stay under the point cap', () => {
    expect(throughPoints(line(2001), 100, 10).length).toBeLessThanOrEqual(10);
  });

  it('returns nothing for a degenerate route', () => {
    expect(throughPoints([[0, 0]])).toEqual([]);
  });
});

describe('edgesFromDevice', () => {
  it('maps native arrays, with -1 as unknown', () => {
    expect(edgesFromDevice({ lengths: [10, 20, 5], limits: [50, -1, 90] })).toEqual([
      { lengthMeters: 10, speedLimitKmh: 50 },
      { lengthMeters: 20, speedLimitKmh: null },
      { lengthMeters: 5, speedLimitKmh: 90 },
    ]);
  });

  it('ignores mismatched or malformed entries', () => {
    expect(edgesFromDevice({ lengths: [10, Number.NaN], limits: [50, 30, 70] })).toEqual([
      { lengthMeters: 10, speedLimitKmh: 50 },
    ]);
    expect(edgesFromDevice({ lengths: [], limits: [] })).toEqual([]);
  });
});
