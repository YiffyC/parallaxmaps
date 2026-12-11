import type { ControlZoneStatus } from './controlZones';

/**
 * Current speed-check zone status, published by `controlZoneSession` and read
 * by the banner hook and CarPlay. Kept free of other dependencies so readers
 * (the CarPlay manager) don't pull in the tracking pipeline.
 */

const listeners = new Set<() => void>();
let status: ControlZoneStatus | null = null;

function statusKey(value: ControlZoneStatus | null): string {
  if (!value) return '';
  const meters =
    value.state === 'approaching' ? value.distanceToStartMeters : value.remainingMeters;
  return `${value.state}:${value.zone.startMeters}:${Math.round(meters)}`;
}

/** Publish a status; listeners run only when what the banner shows changes. */
export function setControlZoneStatus(next: ControlZoneStatus | null): void {
  const changed = statusKey(next) !== statusKey(status);
  status = next;
  if (changed) for (const listener of listeners) listener();
}

/** Current zone status (approaching / inside), or null. */
export function getControlZoneStatus(): ControlZoneStatus | null {
  return status;
}

/** Subscribe to status changes; returns the unsubscribe function. */
export function subscribeControlZoneStatus(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * Limit of the speed-check zone the car is in, in mph (the unit of the route's
 * speed-limit fields), when its cameras carry one. CarPlay's speed badge uses
 * it on roads with no posted limit.
 */
export function controlZoneLimitMph(): number | undefined {
  if (status?.state !== 'inside' || status.zone.maxspeedKmh == null) return undefined;
  return status.zone.maxspeedKmh / 1.609344;
}

/** Tests only. */
export function __resetControlZoneStatus(): void {
  listeners.clear();
  status = null;
}
