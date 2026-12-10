const mockLastKnown = jest.fn();
const mockCurrent = jest.fn();
const mockGetPermission = jest.fn();
const mockRequestPermission = jest.fn();
jest.mock('expo-location', () => ({
  Accuracy: { Balanced: 3 },
  getForegroundPermissionsAsync: (...args: unknown[]) => mockGetPermission(...args),
  requestForegroundPermissionsAsync: (...args: unknown[]) => mockRequestPermission(...args),
  getLastKnownPositionAsync: (...args: unknown[]) => mockLastKnown(...args),
  getCurrentPositionAsync: (...args: unknown[]) => mockCurrent(...args),
}));

import {
  ensureRouteLocationPermission,
  getRouteOrigin,
  ROUTE_ORIGIN_FIX_TIMEOUT_MS,
  ROUTE_ORIGIN_MAX_AGE_MS,
} from '../../src/services/routing/routeOrigin';

const fix = (lat: number, lng: number) => ({ coords: { latitude: lat, longitude: lng } });

beforeEach(() => {
  jest.useRealTimers();
  mockLastKnown.mockReset();
  mockCurrent.mockReset();
});

describe('getRouteOrigin', () => {
  it('uses a recent fix without waiting for GPS', async () => {
    mockLastKnown.mockResolvedValueOnce(fix(47.32, 5.04));

    await expect(getRouteOrigin()).resolves.toEqual({ lat: 47.32, lng: 5.04, source: 'recent' });
    expect(mockLastKnown).toHaveBeenCalledWith(
      expect.objectContaining({ maxAge: ROUTE_ORIGIN_MAX_AGE_MS }),
    );
    expect(mockCurrent).not.toHaveBeenCalled();
  });

  it('waits for a fresh fix when no recent one exists', async () => {
    mockLastKnown.mockResolvedValueOnce(null);
    mockCurrent.mockResolvedValueOnce(fix(48.85, 2.35));

    await expect(getRouteOrigin()).resolves.toEqual({ lat: 48.85, lng: 2.35, source: 'fresh' });
  });

  it('settles for a stale fix when GPS does not answer in time', async () => {
    jest.useFakeTimers();
    mockLastKnown.mockResolvedValueOnce(null).mockResolvedValueOnce(fix(46.84, 3.46));
    mockCurrent.mockReturnValueOnce(new Promise(() => {}));

    const origin = getRouteOrigin();
    await jest.advanceTimersByTimeAsync(ROUTE_ORIGIN_FIX_TIMEOUT_MS);

    await expect(origin).resolves.toEqual({ lat: 46.84, lng: 3.46, source: 'stale' });
  });

  it('keeps waiting for GPS when no fix exists at all', async () => {
    jest.useFakeTimers();
    let answer: (value: unknown) => void = () => {};
    mockLastKnown.mockResolvedValue(null);
    mockCurrent.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));

    const origin = getRouteOrigin();
    await jest.advanceTimersByTimeAsync(ROUTE_ORIGIN_FIX_TIMEOUT_MS);
    answer(fix(1, 2));

    await expect(origin).resolves.toEqual({ lat: 1, lng: 2, source: 'fresh' });
  });

  it('treats a failing last-known lookup as no fix', async () => {
    mockLastKnown.mockRejectedValueOnce(new Error('denied'));
    mockCurrent.mockResolvedValueOnce(fix(3, 4));

    await expect(getRouteOrigin()).resolves.toEqual({ lat: 3, lng: 4, source: 'fresh' });
  });
});

describe('ensureRouteLocationPermission', () => {
  beforeEach(() => {
    mockGetPermission.mockReset();
    mockRequestPermission.mockReset();
  });

  it('does not prompt when access is already granted', async () => {
    mockGetPermission.mockResolvedValueOnce({ granted: true });
    await expect(ensureRouteLocationPermission()).resolves.toBe(true);
    expect(mockRequestPermission).not.toHaveBeenCalled();
  });

  it('asks when access is not granted yet', async () => {
    mockGetPermission.mockResolvedValueOnce({ granted: false });
    mockRequestPermission.mockResolvedValueOnce({ status: 'granted' });
    await expect(ensureRouteLocationPermission()).resolves.toBe(true);
  });

  it('reports a refusal', async () => {
    mockGetPermission.mockRejectedValueOnce(new Error('unavailable'));
    mockRequestPermission.mockResolvedValueOnce({ status: 'denied' });
    await expect(ensureRouteLocationPermission()).resolves.toBe(false);
  });
});
