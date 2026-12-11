/**
 * A position rounded for sending to a third-party service that only needs a
 * neighbourhood, not the user's exact spot (search ranking bias).
 *
 * Two decimals is a ~1.1 km grid north–south (narrower east–west away from the
 * equator): enough for "nearby first" ranking, and no longer a house address.
 */
export const COARSE_DECIMALS = 2;

export function coarseCoordinate(value: number, decimals: number = COARSE_DECIMALS): number {
  if (!Number.isFinite(value)) return value;
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

export function coarseLocation(
  lat: number,
  lng: number,
  decimals: number = COARSE_DECIMALS,
): { lat: number; lng: number } {
  return { lat: coarseCoordinate(lat, decimals), lng: coarseCoordinate(lng, decimals) };
}
