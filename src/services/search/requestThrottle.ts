/**
 * Shared request throttles for public geocoding APIs.
 *
 * Nominatim's usage policy requires at most one request per second across
 * the whole app. Keeping a single throttle instance shared by every call
 * site (address geocoding and category fallback) prevents accidental bursts.
 * The wait is abort-aware so a superseded keystroke does not hold the
 * throttle budget.
 */

import { sleepWithAbort, throwIfAborted } from './abortUtils';

export const NOMINATIM_MIN_INTERVAL_MS = 1_000;

export interface RequestThrottle {
  /** Wait until the minimum interval has elapsed since the last request. */
  wait(signal?: AbortSignal | null): Promise<void>;
  /** Reset the last-request timestamp (tests). */
  reset(): void;
}

export function createRequestThrottle(minIntervalMs: number): RequestThrottle {
  // Each caller reserves its own slot before sleeping. Comparing against the
  // last request time instead let concurrent callers all see the same gap,
  // sleep the same amount and fire together — a burst the budget forbids.
  let nextSlotAt = 0;
  return {
    async wait(signal?: AbortSignal | null): Promise<void> {
      throwIfAborted(signal);
      const now = Date.now();
      const slot = Math.max(now, nextSlotAt);
      nextSlotAt = slot + minIntervalMs;
      if (slot > now) await sleepWithAbort(slot - now, signal);
      throwIfAborted(signal);
    },
    reset(): void {
      nextSlotAt = 0;
    },
  };
}

/** App-wide Nominatim throttle (1 request/second). */
export const nominatimThrottle = createRequestThrottle(NOMINATIM_MIN_INTERVAL_MS);
