import * as Location from 'expo-location';

/** A fix at most this old is good enough to start a route from. */
export const ROUTE_ORIGIN_MAX_AGE_MS = 30_000;
/** ...and at most this imprecise (metres). */
export const ROUTE_ORIGIN_REQUIRED_ACCURACY_M = 100;
/** Longest wait for a fresh fix before settling for any last known one. */
export const ROUTE_ORIGIN_FIX_TIMEOUT_MS = 5_000;

export interface RouteOrigin {
  lat: number;
  lng: number;
  /** Where the fix came from, for timing diagnostics. */
  source: 'recent' | 'fresh' | 'stale';
}

function toOrigin(pos: Location.LocationObject, source: RouteOrigin['source']): RouteOrigin {
  return { lat: pos.coords.latitude, lng: pos.coords.longitude, source };
}

/**
 * Starting point for a route request, without blocking on a new GPS fix.
 *
 * `getCurrentPositionAsync` alone always waits for a fresh fix and has no
 * timeout, which put seconds in front of every route. The map already tracks
 * the user, so a recent fix is almost always on hand.
 */
export async function getRouteOrigin(): Promise<RouteOrigin> {
  const recent = await Location.getLastKnownPositionAsync({
    maxAge: ROUTE_ORIGIN_MAX_AGE_MS,
    requiredAccuracy: ROUTE_ORIGIN_REQUIRED_ACCURACY_M,
  }).catch(() => null);
  if (recent) return toOrigin(recent, 'recent');

  const fresh = Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timedOut = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), ROUTE_ORIGIN_FIX_TIMEOUT_MS);
  });
  try {
    const first = await Promise.race([fresh, timedOut]);
    if (first) return toOrigin(first, 'fresh');
  } finally {
    clearTimeout(timer);
  }

  const stale = await Location.getLastKnownPositionAsync().catch(() => null);
  if (stale) return toOrigin(stale, 'stale');
  // Nothing on hand at all: the fresh fix is the only answer left.
  return toOrigin(await fresh, 'fresh');
}

/**
 * Foreground location permission for a route request.
 *
 * `requestForegroundPermissionsAsync` goes through the system prompt path even
 * when access is already granted; it took 1.4 s of a route request on a
 * device. Read the current status first and only ask when it is not granted.
 */
export async function ensureRouteLocationPermission(): Promise<boolean> {
  const current = await Location.getForegroundPermissionsAsync().catch(() => null);
  if (current?.granted) return true;
  const { status } = await Location.requestForegroundPermissionsAsync();
  return status === 'granted';
}
