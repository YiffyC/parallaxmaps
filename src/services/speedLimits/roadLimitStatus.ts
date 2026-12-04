/**
 * OSM posted limit of the road under the car (mph, the unit of the route's
 * speed-limit fields), published by `roadLimitSession`. Free of other
 * dependencies so the CarPlay manager can read it without the tracking
 * pipeline.
 */

const listeners = new Set<() => void>();
let limitMph: number | null = null;

export function setRoadLimitMph(next: number | null): void {
  const rounded = next === null ? null : Math.round(next * 100) / 100;
  if (rounded === limitMph) return;
  limitMph = rounded;
  for (const listener of listeners) listener();
}

/** OSM limit of the road under the car in mph, or null when unknown. */
export function getRoadLimitMph(): number | null {
  return limitMph;
}

export function subscribeRoadLimit(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Tests only. */
export function __resetRoadLimitStatus(): void {
  listeners.clear();
  limitMph = null;
}
