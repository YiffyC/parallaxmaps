/**
 * Abuse limits of the seed node. Anyone on the internet can connect to it, so
 * every input is bounded before it costs memory or a signature check.
 */
export const PEER_LIMITS = Object.freeze({
  /** An incident envelope is < 1 KB; anything this big is not ours. */
  MAX_MESSAGE_BYTES: 16 * 1024,
  /** Same window as the app's probe budget. */
  WINDOW_MS: 5 * 60 * 1000,
  /**
   * Messages per connection per window. An honest phone sends a probe every
   * 5 s (60) and republishes at most 10 incidents with their votes (~170).
   */
  MESSAGE_BUDGET: 600,
  /** Connections per remote IP (wide: carrier NAT shares addresses). */
  MAX_CONNECTIONS_PER_IP: 8,
  /** One report per reporter key per minute, by report time (as the app). */
  REPORT_INTERVAL_MS: 60 * 1000,
  /** New incidents accepted per cell per window, whoever reports them. */
  CELL_NEW_INCIDENTS: 30,
  /** Relay frames are larger (event wrapper) but still small. */
  MAX_RELAY_FRAME_BYTES: 64 * 1024,
});

/** Sliding-window counter per key. */
export class RateWindow {
  constructor(windowMs) {
    this.windowMs = windowMs;
    this.hits = new Map();
  }

  /** Count a hit for `key` at `now`; returns the hits within the window. */
  hit(key, now) {
    const kept = (this.hits.get(key) || []).filter((t) => t > now - this.windowMs);
    kept.push(now);
    this.hits.set(key, kept);
    return kept.length;
  }

  /** Forget keys with no hit in the window (call periodically). */
  prune(now) {
    for (const [key, times] of this.hits) {
      if (times[times.length - 1] <= now - this.windowMs) this.hits.delete(key);
    }
  }

  delete(key) {
    this.hits.delete(key);
  }
}

/** Report times per reporter key: one per REPORT_INTERVAL_MS, by report time. */
export class ReporterLimiter {
  constructor(intervalMs = PEER_LIMITS.REPORT_INTERVAL_MS) {
    this.intervalMs = intervalMs;
    this.times = new Map();
  }

  /** True (and remembered) when this report time is far enough from the key's others. */
  allow(pubkey, reportedAt) {
    const times = this.times.get(pubkey) || [];
    if (times.some((t) => Math.abs(t - reportedAt) < this.intervalMs)) return false;
    this.times.set(pubkey, [...times, reportedAt].slice(-10));
    if (this.times.size > 5_000) this.times.delete(this.times.keys().next().value);
    return true;
  }
}
