/**
 * Sybil-resistant traffic probe aggregation for the Hyperswarm worklet.
 *
 * Port of src/services/traffic/probeAggregation.ts (the app runs that one on
 * Nostr probes; this one runs on mesh probes, where the source is the
 * Hyperswarm connection). The rules and constants must stay identical:
 * __tests__/unit/probeAggregatorContract.test.ts replays the same scenario
 * through both. Read the TypeScript file for the reasoning behind each rule.
 *
 * Pure: no Bare/Node APIs, so it bundles with bare-pack and runs under Node.
 */

export const AGGREGATION = Object.freeze({
  MAX_SPEED_MPH: 125,
  MAX_FUTURE_S: 60,
  MAX_AGE_S: 300,
  WINDOW_S: 300,
  SPARSE_WINDOW_S: 900,
  QUORUM: 3,
  STRONG_QUORUM: 5,
  YOUNG_KEY_S: 60,
  YOUNG_WEIGHT: 0.5,
  SOURCE_BUDGET: 120,
  SOURCE_DISCONNECT: 240,
  MAX_TRAVEL_MPS: 70,
  TRAVEL_SLACK_M: 2500,
});

const BASE32 = '0123456789bcdefghjkmnpqrstuvwxyz';

/** Geohash cell centre, or null for an invalid hash. */
export function geohashCenter(hash) {
  let latMin = -90;
  let latMax = 90;
  let lngMin = -180;
  let lngMax = 180;
  let isLng = true;
  for (const char of hash) {
    const idx = BASE32.indexOf(char);
    if (idx === -1) return null;
    for (let bit = 4; bit >= 0; bit--) {
      const mask = 1 << bit;
      if (isLng) {
        const mid = (lngMin + lngMax) / 2;
        if (idx & mask) lngMin = mid;
        else lngMax = mid;
      } else {
        const mid = (latMin + latMax) / 2;
        if (idx & mask) latMin = mid;
        else latMax = mid;
      }
      isLng = !isLng;
    }
  }
  return { lat: (latMin + latMax) / 2, lng: (lngMin + lngMax) / 2 };
}

export function classifyCongestion(avgSpeedMph) {
  if (avgSpeedMph < 3) return 'stopped';
  if (avgSpeedMph < 15) return 'congested';
  if (avgSpeedMph < 30) return 'slow';
  return 'free_flow';
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function weightedMedian(votes) {
  const sorted = [...votes].sort((a, b) => a.value - b.value);
  const total = sorted.reduce((s, v) => s + v.weight, 0);
  let acc = 0;
  for (let i = 0; i < sorted.length; i++) {
    acc += sorted[i].weight;
    if (acc > total / 2) return sorted[i].value;
    if (acc === total / 2) return (sorted[i].value + sorted[i + 1].value) / 2;
  }
  return sorted[sorted.length - 1].value;
}

function distanceM(a, b) {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLng = (b.lng - a.lng) * rad;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.min(1, Math.sqrt(h)));
}

export class ProbeAggregator {
  constructor() {
    this.segments = new Map();
    this.keys = new Map();
    this.sources = new Map();
    this.published = new Map();
    this.baseline = new Map();
    this.lastPruneAt = 0;
  }

  /**
   * @param probe {{ segmentId, geohash6, speedMph, timestamp, key, source }}
   * @param now epoch seconds
   * @returns {{ accepted: boolean, reason?: string, disconnect?: boolean, state: object|null }}
   */
  ingest(probe, now) {
    const A = AGGREGATION;
    if (
      !probe.segmentId ||
      !probe.key ||
      !Number.isFinite(probe.speedMph) ||
      probe.speedMph < 0 ||
      probe.speedMph > A.MAX_SPEED_MPH ||
      !Number.isFinite(probe.timestamp)
    ) {
      return { accepted: false, reason: 'invalid', state: null };
    }
    if (probe.timestamp > now + A.MAX_FUTURE_S) {
      return { accepted: false, reason: 'future', state: null };
    }
    if (probe.timestamp < now - A.MAX_AGE_S) {
      return { accepted: false, reason: 'stale', state: null };
    }

    if (probe.source !== null) {
      const sent = (this.sources.get(probe.source) || []).filter((t) => t > now - A.WINDOW_S);
      sent.push(now);
      this.sources.set(probe.source, sent);
      if (sent.length > A.SOURCE_BUDGET) {
        return {
          accepted: false,
          reason: 'budget',
          disconnect: sent.length > A.SOURCE_DISCONNECT,
          state: null,
        };
      }
    }

    const position = probe.geohash6 ? geohashCenter(probe.geohash6) : null;
    const known = this.keys.get(probe.key);
    if (known && position) {
      const elapsed = Math.max(Math.abs(probe.timestamp - known.lastTimestamp), 5);
      if (distanceM(known, position) > elapsed * A.MAX_TRAVEL_MPS + A.TRAVEL_SLACK_M) {
        return { accepted: false, reason: 'teleport', state: null };
      }
    }
    this.keys.set(probe.key, {
      firstSeen: known ? known.firstSeen : now,
      lastSeen: now,
      lat: position ? position.lat : known ? known.lat : 0,
      lng: position ? position.lng : known ? known.lng : 0,
      lastTimestamp: probe.timestamp,
    });

    const entries = (this.segments.get(probe.segmentId) || []).filter(
      (e) => e.timestamp > now - A.SPARSE_WINDOW_S,
    );
    entries.push({ key: probe.key, speedMph: probe.speedMph, timestamp: probe.timestamp });
    this.segments.set(probe.segmentId, entries);

    this.prune(now);
    return { accepted: true, state: this.recompute(probe.segmentId, now) };
  }

  recompute(segmentId, now) {
    const A = AGGREGATION;
    const all = this.segments.get(segmentId) || [];
    const recent = all.filter((e) => e.timestamp > now - A.WINDOW_S);
    const votesOf = (entries) => {
      const byKey = new Map();
      for (const e of entries) {
        const speeds = byKey.get(e.key) || [];
        speeds.push(e.speedMph);
        byKey.set(e.key, speeds);
      }
      return [...byKey.entries()].map(([key, speeds]) => {
        const info = this.keys.get(key);
        const young = !info || now - info.firstSeen < A.YOUNG_KEY_S;
        return { value: median(speeds), weight: young ? A.YOUNG_WEIGHT : 1 };
      });
    };
    const weightOf = (vs) => vs.reduce((s, v) => s + v.weight, 0);

    let votes = votesOf(recent);
    if (weightOf(votes) < A.QUORUM) votes = votesOf(all);
    if (votes.length === 0) {
      this.published.delete(segmentId);
      return null;
    }

    const speed = weightedMedian(votes);
    const level = classifyCongestion(speed);
    const suddenJam =
      (level === 'congested' || level === 'stopped') &&
      this.baseline.get(segmentId) === 'free_flow';
    const required = suddenJam ? A.STRONG_QUORUM : A.QUORUM;
    if (weightOf(votes) < required) {
      this.published.delete(segmentId);
      return null;
    }

    const state = {
      segmentId,
      avgSpeedMph: Math.round(speed * 10) / 10,
      sampleCount: votes.length,
      congestionLevel: level,
      lastUpdated: now,
    };
    this.published.set(segmentId, state);
    this.baseline.set(segmentId, level);
    return state;
  }

  prune(now) {
    const A = AGGREGATION;
    if (now - this.lastPruneAt < 30) return;
    this.lastPruneAt = now;
    for (const [segmentId, entries] of this.segments) {
      if (!entries.some((e) => e.timestamp > now - A.SPARSE_WINDOW_S)) {
        this.segments.delete(segmentId);
        this.published.delete(segmentId);
        this.baseline.delete(segmentId);
      }
    }
    for (const [key, info] of this.keys) {
      if (info.lastSeen < now - A.SPARSE_WINDOW_S) this.keys.delete(key);
    }
    for (const [source, sent] of this.sources) {
      if (sent[sent.length - 1] < now - A.WINDOW_S) this.sources.delete(source);
    }
  }

  get(segmentId) {
    return this.published.get(segmentId);
  }

  all() {
    return [...this.published.values()];
  }

  clear() {
    this.segments.clear();
    this.keys.clear();
    this.sources.clear();
    this.published.clear();
    this.baseline.clear();
  }
}
