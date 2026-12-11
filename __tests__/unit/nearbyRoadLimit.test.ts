jest.mock('../../src/services/overpassClient', () => ({ overpassFetch: jest.fn() }));
jest.mock('../../src/services/diagnostics/diagnosticsLog', () => ({ logDiagnostic: jest.fn() }));

import { NearbyRoadLimit } from '../../src/services/speedLimits/nearbyRoadLimit';
import type { TraceEdge } from '../../src/services/speedLimits/valhallaRoadLimits';

const flush = () => new Promise((resolve) => setImmediate(resolve));
// ~33 m per step east at 47.9° N.
const step = (i: number): [number, number] => [47.9, 1.9 + i * 0.00045];

describe('NearbyRoadLimit', () => {
  it('reads the limit of the last traced edge, without touching Overpass', async () => {
    let t = 0;
    const fetchWays = jest.fn();
    const trace = jest.fn(
      async (): Promise<TraceEdge[]> => [
        { lengthMeters: 30, speedLimitKmh: 50 },
        { lengthMeters: 30, speedLimitKmh: 30 },
      ],
    );
    const limit = new NearbyRoadLimit(fetchWays, () => t, trace);

    expect(limit.update(...step(0), null)).toBeNull();
    t += 1000;
    limit.update(...step(1), null);
    await flush();
    expect(trace).toHaveBeenCalledTimes(1);
    expect(trace.mock.calls[0][0]).toHaveLength(2);
    expect(limit.update(...step(1), null)).toBe(30);
    expect(fetchWays).not.toHaveBeenCalled();
  });

  it('does not trace again until the car moved and the interval passed', async () => {
    let t = 0;
    const trace = jest.fn(
      async (): Promise<TraceEdge[]> => [{ lengthMeters: 1, speedLimitKmh: 90 }],
    );
    const limit = new NearbyRoadLimit(jest.fn(), () => t, trace);
    limit.update(...step(0), null);
    limit.update(...step(1), null);
    await flush();
    t += 1000;
    limit.update(...step(3), null); // moved, but under the 3 s floor
    expect(trace).toHaveBeenCalledTimes(1);
    t += 3000;
    limit.update(...step(3), null);
    await flush();
    expect(trace).toHaveBeenCalledTimes(2);
  });

  it('falls back to Overpass ways once the trace fails', async () => {
    let t = 0;
    const fetchWays = jest.fn(async () => ({ elements: [] }));
    const trace = jest.fn(async (): Promise<TraceEdge[]> => {
      throw new Error('HTTP 502');
    });
    const limit = new NearbyRoadLimit(fetchWays, () => t, trace);
    limit.update(...step(0), null);
    expect(fetchWays).not.toHaveBeenCalled();
    limit.update(...step(1), null);
    await flush();
    limit.update(...step(2), null);
    expect(fetchWays).toHaveBeenCalledTimes(1);
  });

  it('forgets a traced limit after a jump far away', async () => {
    let t = 0;
    const trace = jest.fn(
      async (): Promise<TraceEdge[]> => [{ lengthMeters: 1, speedLimitKmh: 70 }],
    );
    const limit = new NearbyRoadLimit(
      jest.fn(async () => ({ elements: [] })),
      () => t,
      trace,
    );
    limit.update(...step(0), null);
    limit.update(...step(1), null);
    await flush();
    expect(limit.update(...step(1), null)).toBe(70);
    expect(limit.update(48.5, 2.5, null)).toBeNull();
  });
});
