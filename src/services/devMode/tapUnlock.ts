/**
 * "Tap the version seven times" unlock for developer mode, as on Android.
 *
 * Taps count only while each one follows the previous within `windowMs`; a
 * slower tap starts the count again. Pure: the caller passes the clock.
 */
export const DEV_MODE_TAPS = 7;
export const DEV_MODE_TAP_WINDOW_MS = 1500;
/** Start telling the user how many taps are left once this few remain. */
export const DEV_MODE_HINT_FROM = 3;

export interface TapResult {
  /** Taps still needed; 0 when this tap unlocked. */
  remaining: number;
  unlocked: boolean;
}

export class TapUnlock {
  private count = 0;
  private lastAt = -Infinity;

  constructor(
    private readonly required: number = DEV_MODE_TAPS,
    private readonly windowMs: number = DEV_MODE_TAP_WINDOW_MS,
  ) {}

  tap(now: number): TapResult {
    this.count = now - this.lastAt <= this.windowMs ? this.count + 1 : 1;
    this.lastAt = now;
    if (this.count >= this.required) {
      this.reset();
      return { remaining: 0, unlocked: true };
    }
    return { remaining: this.required - this.count, unlocked: false };
  }

  reset(): void {
    this.count = 0;
    this.lastAt = -Infinity;
  }
}

/** The version row's text, e.g. "1.0.0 (510)", or the version alone. */
export function formatAppVersion(
  version: string | null | undefined,
  build: string | null | undefined,
): string {
  const v = version?.trim() || '—';
  const b = build?.trim();
  return b ? `${v} (${b})` : v;
}
