import { act } from '@testing-library/react-native';

jest.mock('../../src/services/diagnostics/diagnosticsLog', () => ({ logDiagnostic: jest.fn() }));
jest.mock('../../src/services/overpassClient', () => ({ overpassFetch: jest.fn() }));
jest.mock('../../src/services/navigation/trackingService', () => ({ getRouteCoords: jest.fn() }));

import { getRouteCoords } from '../../src/services/navigation/trackingService';
import {
  __resetRoadLimitSession,
  initRoadLimitSession,
} from '../../src/services/speedLimits/roadLimitSession';
import { getRoadLimitMph } from '../../src/services/speedLimits/roadLimitStatus';
import { useNavigationStore } from '../../src/stores/navigationStore';
import { useNavigationTrackingStore } from '../../src/stores/navigationTrackingStore';

const ROUTE: [number, number][] = Array.from({ length: 21 }, (_, i) => [i * 0.001, 0]);
const PAYLOAD = {
  elements: [
    {
      type: 'way',
      tags: { highway: 'primary', maxspeed: '90' },
      geometry: [
        { lat: 0, lon: 0 },
        { lat: 0, lon: 0.01 },
      ],
    },
    {
      type: 'way',
      tags: { highway: 'primary', maxspeed: '50' },
      geometry: [
        { lat: 0, lon: 0.01 },
        { lat: 0, lon: 0.02 },
      ],
    },
  ],
};
const fetchWays = jest.fn();
const flush = () => act(async () => {});
let clock = 1_000_000;
// Each fix is 3 s after the previous one (past FETCH_DELAY_MS).
const driveTo = (lng: number) =>
  act(() => {
    clock += 3_000;
    useNavigationTrackingStore.getState().setNavPosition([lng, 0]);
  });

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(Date, 'now').mockImplementation(() => clock);
  fetchWays.mockResolvedValue(PAYLOAD);
  __resetRoadLimitSession(fetchWays);
  (getRouteCoords as jest.Mock).mockReturnValue(ROUTE);
  useNavigationStore.setState({ isNavigating: false, costing: 'auto' });
  useNavigationTrackingStore.getState().setNavPosition(null);
});

it('publishes the OSM limit of the road under the car during a driving trip', async () => {
  initRoadLimitSession();
  driveTo(0.003);
  expect(fetchWays).not.toHaveBeenCalled();

  act(() => useNavigationStore.setState({ isNavigating: true }));
  // The first fix only notes the route; the next one, 3 s later, fetches.
  expect(fetchWays).not.toHaveBeenCalled();
  driveTo(0.003);
  await flush();
  expect(fetchWays).toHaveBeenCalledTimes(1);
  expect(getRoadLimitMph()).toBeCloseTo(90 / 1.609344, 1);

  driveTo(0.015);
  expect(getRoadLimitMph()).toBeCloseTo(50 / 1.609344, 1);
  // Same route: no new request.
  expect(fetchWays).toHaveBeenCalledTimes(1);

  act(() => useNavigationStore.setState({ isNavigating: false }));
  expect(getRoadLimitMph()).toBeNull();
});

it('stays unknown, and retries later, when Overpass fails', async () => {
  fetchWays.mockRejectedValueOnce(new Error('busy'));
  initRoadLimitSession();
  act(() => useNavigationStore.setState({ isNavigating: true }));
  driveTo(0.002); // notes the route
  driveTo(0.003); // 3 s later: fetches, and fails
  await flush();
  expect(fetchWays).toHaveBeenCalledTimes(1);
  expect(getRoadLimitMph()).toBeNull();

  clock += 61_000;
  driveTo(0.004);
  await flush();
  expect(fetchWays).toHaveBeenCalledTimes(2);
  expect(getRoadLimitMph()).toBeCloseTo(90 / 1.609344, 1);
});

afterEach(() => {
  (Date.now as jest.Mock).mockRestore?.();
});

it('does nothing for a walking trip', async () => {
  initRoadLimitSession();
  act(() => useNavigationStore.setState({ isNavigating: true, costing: 'pedestrian' }));
  driveTo(0.003);
  await flush();
  expect(fetchWays).not.toHaveBeenCalled();
});

describe('long routes (several corridor chunks)', () => {
  // ~55 km along the equator: more than one 300-sample Overpass chunk.
  const LONG: [number, number][] = Array.from({ length: 501 }, (_, i) => [i * 0.001, 0]);
  const START_WAY = {
    elements: [
      {
        type: 'way',
        tags: { highway: 'primary', maxspeed: '80' },
        geometry: [
          { lat: 0, lon: 0 },
          { lat: 0, lon: 0.05 },
        ],
      },
    ],
  };

  beforeEach(() => {
    (getRouteCoords as jest.Mock).mockReturnValue(LONG);
  });

  it('shows the limit from the first chunk while later chunks are still loading', async () => {
    let releaseSecond: (value: unknown) => void = () => {};
    fetchWays
      .mockResolvedValueOnce(START_WAY)
      .mockImplementationOnce(() => new Promise((resolve) => (releaseSecond = resolve)));
    initRoadLimitSession();
    act(() => useNavigationStore.setState({ isNavigating: true }));
    driveTo(0.01);
    driveTo(0.01);
    await flush();
    expect(fetchWays).toHaveBeenCalledTimes(2);
    // Second chunk still pending, yet the road under the car already has its limit.
    expect(getRoadLimitMph()).toBeCloseTo(80 / 1.609344, 1);
    releaseSecond({ elements: [] });
    await flush();
  });

  it('keeps the chunks that answered and retries only the one that failed', async () => {
    fetchWays.mockResolvedValueOnce(START_WAY).mockRejectedValueOnce(new Error('timeout'));
    initRoadLimitSession();
    act(() => useNavigationStore.setState({ isNavigating: true }));
    driveTo(0.01);
    driveTo(0.01);
    await flush();
    expect(fetchWays).toHaveBeenCalledTimes(2);
    expect(getRoadLimitMph()).toBeCloseTo(80 / 1.609344, 1);

    fetchWays.mockResolvedValue({ elements: [] });
    clock += 61_000;
    driveTo(0.02);
    await flush();
    // One retry request, for the missing chunk only; the known limit stayed up.
    expect(fetchWays).toHaveBeenCalledTimes(3);
    expect(getRoadLimitMph()).toBeCloseTo(80 / 1.609344, 1);
  });
});

describe('on-device source (offline routing graph)', () => {
  const EDGES = [
    { lengthMeters: 1113, speedLimitKmh: 70 },
    { lengthMeters: 1113, speedLimitKmh: 30 },
  ];

  it('uses the phone first: no network request at all', async () => {
    const device = jest.fn().mockResolvedValue(EDGES);
    const trace = jest.fn();
    __resetRoadLimitSession(fetchWays, trace, device);
    initRoadLimitSession();
    act(() => useNavigationStore.setState({ isNavigating: true }));
    driveTo(0.003);
    driveTo(0.003);
    await flush();
    expect(device).toHaveBeenCalledTimes(1);
    expect(trace).not.toHaveBeenCalled();
    expect(fetchWays).not.toHaveBeenCalled();
    expect(getRoadLimitMph()).toBeCloseTo(70 / 1.609344, 1);
    driveTo(0.015);
    expect(getRoadLimitMph()).toBeCloseTo(30 / 1.609344, 1);
  });

  it('asks the network only when no offline graph covers the route', async () => {
    const device = jest.fn().mockResolvedValue(null);
    const trace = jest.fn().mockResolvedValue([
      { lengthMeters: 1113, speedLimitKmh: 90 },
      { lengthMeters: 1113, speedLimitKmh: 50 },
    ]);
    __resetRoadLimitSession(fetchWays, trace, device);
    initRoadLimitSession();
    act(() => useNavigationStore.setState({ isNavigating: true }));
    driveTo(0.003);
    driveTo(0.003);
    await flush();
    expect(device).toHaveBeenCalledTimes(1);
    expect(trace).toHaveBeenCalledTimes(1);
    expect(getRoadLimitMph()).toBeCloseTo(90 / 1.609344, 1);
  });

  it('falls back to the network when the engine fails', async () => {
    const device = jest.fn().mockRejectedValue(new Error('no route'));
    const trace = jest.fn().mockResolvedValue([{ lengthMeters: 2226, speedLimitKmh: 80 }]);
    __resetRoadLimitSession(fetchWays, trace, device);
    initRoadLimitSession();
    act(() => useNavigationStore.setState({ isNavigating: true }));
    driveTo(0.003);
    driveTo(0.003);
    await flush();
    expect(trace).toHaveBeenCalledTimes(1);
    expect(getRoadLimitMph()).toBeCloseTo(80 / 1.609344, 1);
  });
});

describe('Valhalla trace_attributes source', () => {
  // ROUTE is ~2.2 km along the equator: 1.1 km at 90, then 1.1 km at 50.
  const EDGES = [
    { lengthMeters: 1113, speedLimitKmh: 90 },
    { lengthMeters: 1113, speedLimitKmh: 50 },
  ];

  it('uses Valhalla first and never asks Overpass when it answers', async () => {
    const trace = jest.fn().mockResolvedValue(EDGES);
    __resetRoadLimitSession(fetchWays, trace);
    initRoadLimitSession();
    act(() => useNavigationStore.setState({ isNavigating: true }));
    driveTo(0.003);
    driveTo(0.003);
    await flush();
    expect(trace).toHaveBeenCalledTimes(1);
    expect(fetchWays).not.toHaveBeenCalled();
    expect(getRoadLimitMph()).toBeCloseTo(90 / 1.609344, 1);
    driveTo(0.015);
    expect(getRoadLimitMph()).toBeCloseTo(50 / 1.609344, 1);
  });

  it('falls back to the Overpass corridor when Valhalla fails', async () => {
    const trace = jest.fn().mockRejectedValue(new Error('HTTP 503'));
    __resetRoadLimitSession(fetchWays, trace);
    initRoadLimitSession();
    act(() => useNavigationStore.setState({ isNavigating: true }));
    driveTo(0.003);
    driveTo(0.003);
    await flush();
    expect(trace).toHaveBeenCalledTimes(1);
    expect(fetchWays).toHaveBeenCalledTimes(1);
    expect(getRoadLimitMph()).toBeCloseTo(90 / 1.609344, 1);
  });
});
