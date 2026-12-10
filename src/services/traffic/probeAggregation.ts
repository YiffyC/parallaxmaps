/**
 * Sybil-resistant aggregation of anonymous traffic probes.
 *
 * Probes carry no durable identity (keys rotate, see probeCollector), so this
 * cannot stop a determined attacker without attested tokens. It stops the cheap
 * attacks and keeps honest data from being skewed:
 *
 * - **Budget per source.** On the mesh a source is a Hyperswarm connection,
 *   which outlives key rotation. More than SOURCE_BUDGET probes in the window
 *   are dropped; past SOURCE_DISCONNECT the caller should drop the peer.
 * - **Physical bounds.** Impossible speed, a timestamp in the future or too
 *   old, and a key that jumps further than a car could drive since its last
 *   probe are rejected. History is never used to reject (a real accident *is*
 *   an anomaly), only to raise the quorum.
 * - **One vote per key.** Each key's probes collapse to their median, and the
 *   segment speed is the weighted median of those votes, so one slow car
 *   sampling every 5 s does not outvote ten cars.
 * - **Quorum.** A slowdown is only published once enough distinct keys agree:
 *   QUORUM, or STRONG_QUORUM when a segment published as free-flowing
 *   suddenly reports a jam. Sparse segments look back SPARSE_WINDOW_S to reach it.
 * - **Young keys weigh less.** A key first seen less than YOUNG_KEY_S ago
 *   (fresh after rotation, or forged) counts for YOUNG_WEIGHT of a vote.
 *
 * Mirrored by `backend/probe-aggregator.mjs` (the Hyperswarm worklet), checked
 * by __tests__/unit/probeAggregatorContract.test.ts. Change both together.
 */

import type { AggregatedTrafficState, CongestionLevel } from '../../models/traffic';
import { decode as geohashDecode } from '../../utils/geohash';

export const AGGREGATION = {
  /** Absolute speed cap (≈ 200 km/h). */
  MAX_SPEED_MPH: 125,
  /** Clock skew tolerated for a timestamp ahead of ours. */
  MAX_FUTURE_S: 60,
  /** Older probes are stale. */
  MAX_AGE_S: 300,
  WINDOW_S: 300,
  /** Look-back for segments too quiet to reach the quorum in WINDOW_S. */
  SPARSE_WINDOW_S: 900,
  QUORUM: 3,
  STRONG_QUORUM: 5,
  YOUNG_KEY_S: 60,
  YOUNG_WEIGHT: 0.5,
  /** Honest rate is 1 probe / 5 s = 60 per window; allow twice that. */
  SOURCE_BUDGET: 120,
  SOURCE_DISCONNECT: 240,
  /** Fastest plausible travel between two probes of one key (≈ 250 km/h). */
  MAX_TRAVEL_MPS: 70,
  /** Geohash6 cells are ~1.2 × 0.6 km: their centres can be this far apart. */
  TRAVEL_SLACK_M: 2_500,
} as const;

export interface ProbeSample {
  segmentId: string;
  geohash6: string;
  speedMph: number;
  /** Epoch seconds. */
  timestamp: number;
  /** Rotating probe id / ephemeral pubkey: one vote. */
  key: string;
  /** Connection (mesh) or relay pubkey (Nostr): what the budget is charged to. */
  source: string | null;
}

export type RejectReason = 'invalid' | 'future' | 'stale' | 'teleport' | 'budget';

export interface IngestResult {
  accepted: boolean;
  reason?: RejectReason;
  /** The source exceeded SOURCE_DISCONNECT: drop the connection. */
  disconnect?: boolean;
  /** The segment's published state after this probe (null: below quorum). */
  state: AggregatedTrafficState | null;
}

interface Entry {
  key: string;
  speedMph: number;
  timestamp: number;
}

interface KeyInfo {
  firstSeen: number;
  lastSeen: number;
  lat: number;
  lng: number;
  lastTimestamp: number;
}

export function classifyCongestion(avgSpeedMph: number): CongestionLevel {
  if (avgSpeedMph < 3) return 'stopped';
  if (avgSpeedMph < 15) return 'congested';
  if (avgSpeedMph < 30) return 'slow';
  return 'free_flow';
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * Weighted median; an exact half split takes the midpoint, so a tie between
 * slow and fast voters does not lean towards a jam.
 */
function weightedMedian(votes: Array<{ value: number; weight: number }>): number {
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

function distanceM(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLng = (b.lng - a.lng) * rad;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.min(1, Math.sqrt(h)));
}

export class ProbeAggregator {
  private readonly segments = new Map<string, Entry[]>();
  private readonly keys = new Map<string, KeyInfo>();
  private readonly sources = new Map<string, number[]>();
  private readonly published = new Map<string, AggregatedTrafficState>();
  /**
   * Last level each segment was published at. Kept while a segment is below
   * quorum, so withholding a jam does not reset the stronger quorum it needs.
   */
  private readonly baseline = new Map<string, CongestionLevel>();

  ingest(probe: ProbeSample, now: number): IngestResult {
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
      const sent = (this.sources.get(probe.source) ?? []).filter((t) => t > now - A.WINDOW_S);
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

    let position: { lat: number; lng: number } | null = null;
    try {
      position = probe.geohash6 ? geohashDecode(probe.geohash6) : null;
    } catch {
      position = null;
    }
    const known = this.keys.get(probe.key);
    if (known && position) {
      const elapsed = Math.max(Math.abs(probe.timestamp - known.lastTimestamp), 5);
      if (distanceM(known, position) > elapsed * A.MAX_TRAVEL_MPS + A.TRAVEL_SLACK_M) {
        return { accepted: false, reason: 'teleport', state: null };
      }
    }
    this.keys.set(probe.key, {
      firstSeen: known?.firstSeen ?? now,
      lastSeen: now,
      lat: position?.lat ?? known?.lat ?? 0,
      lng: position?.lng ?? known?.lng ?? 0,
      lastTimestamp: probe.timestamp,
    });

    const entries = (this.segments.get(probe.segmentId) ?? []).filter(
      (e) => e.timestamp > now - A.SPARSE_WINDOW_S,
    );
    entries.push({ key: probe.key, speedMph: probe.speedMph, timestamp: probe.timestamp });
    this.segments.set(probe.segmentId, entries);

    this.prune(now);
    return { accepted: true, state: this.recompute(probe.segmentId, now) };
  }

  private recompute(segmentId: string, now: number): AggregatedTrafficState | null {
    const A = AGGREGATION;
    const all = this.segments.get(segmentId) ?? [];
    const recent = all.filter((e) => e.timestamp > now - A.WINDOW_S);
    const votesOf = (entries: Entry[]) => {
      const byKey = new Map<string, number[]>();
      for (const e of entries) {
        const speeds = byKey.get(e.key) ?? [];
        speeds.push(e.speedMph);
        byKey.set(e.key, speeds);
      }
      return [...byKey.entries()].map(([key, speeds]) => {
        const info = this.keys.get(key);
        const young = !info || now - info.firstSeen < A.YOUNG_KEY_S;
        return { value: median(speeds), weight: young ? A.YOUNG_WEIGHT : 1 };
      });
    };

    let votes = votesOf(recent);
    const weightOf = (vs: Array<{ weight: number }>) => vs.reduce((s, v) => s + v.weight, 0);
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

    const state: AggregatedTrafficState = {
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

  private lastPruneAt = 0;

  private prune(now: number): void {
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

  get(segmentId: string): AggregatedTrafficState | undefined {
    return this.published.get(segmentId);
  }

  all(): AggregatedTrafficState[] {
    return [...this.published.values()];
  }

  clear(): void {
    this.segments.clear();
    this.keys.clear();
    this.sources.clear();
    this.published.clear();
    this.baseline.clear();
  }
}
