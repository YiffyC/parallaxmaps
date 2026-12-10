/**
 * Sybil-resistant aggregation of anonymous traffic probes.
 *
 * ONE module for both runtimes: the Bare worklet imports it directly (this
 * folder is `"type": "module"`), the app through
 * src/services/traffic/probeAggregation.ts (Metro and Jest transform it), and
 * its types live in probe-aggregator.d.ts. Pure: no Bare/Node/RN API.
 *
 * Probes carry no durable identity (ids rotate), so without attested tokens a
 * determined attacker cannot be stopped. This stops the cheap attacks and keeps
 * honest data from being skewed:
 *
 * - Budget per source: on the mesh a source is a Hyperswarm connection, which
 *   outlives id rotation (SOURCE_BUDGET, disconnect past SOURCE_DISCONNECT),
 *   and connections are also charged per IP (GROUP_BUDGET, wide for carrier NAT).
 * - Physical bounds: impossible speed, a future or too old timestamp, an id
 *   that jumps further than a car could drive. History never rejects (a real
 *   accident is an anomaly); it only raises the quorum.
 * - One vote per id: its probes collapse to their median; the segment speed is
 *   the weighted median of the votes, with a midpoint on an even split.
 * - Weights: a young id (first seen < YOUNG_KEY_S ago, fresh after rotation or
 *   forged) counts YOUNG_WEIGHT; a relay (Nostr) vote counts RELAY_WEIGHT,
 *   since a relay is open to anyone with free keys; a probe older than
 *   FRESH_S loses weight down to OLD_WEIGHT_MIN at MAX_AGE_S.
 * - Quorum: QUORUM weight to confirm a state, STRONG_QUORUM to flip a segment
 *   last confirmed free-flowing to a jam, and a jam needs MESH_WEIGHT_FOR_JAM
 *   from the mesh: relay votes alone never confirm one. Quiet segments look
 *   back MAX_AGE_S. Below quorum the state is returned unconfirmed: never for
 *   routing or ETAs.
 */

/** Probe wire version this build emits. v1 = before this aggregator. */
export const PROBE_PROTOCOL_VERSION = 2;

export const AGGREGATION = Object.freeze({
  /** Absolute speed cap (≈ 200 km/h). */
  MAX_SPEED_MPH: 125,
  /** Clock skew tolerated for a timestamp ahead of ours. */
  MAX_FUTURE_S: 60,
  /**
   * Oldest accepted probe. Senders hold probes for a few hundred metres to
   * hide trip ends, which in a jam takes minutes. A forger gains nothing: it
   * can stamp fake probes as fresh anyway.
   */
  MAX_AGE_S: 900,
  /** Probes up to this age count fully. */
  FRESH_S: 300,
  OLD_WEIGHT_MIN: 0.25,
  QUORUM: 3,
  STRONG_QUORUM: 5,
  YOUNG_KEY_S: 60,
  YOUNG_WEIGHT: 0.5,
  RELAY_WEIGHT: 0.5,
  MESH_WEIGHT_FOR_JAM: 1,
  /** An honest device sends one probe per 5 s: 60 per window. */
  SOURCE_BUDGET: 120,
  SOURCE_DISCONNECT: 240,
  /** Per IP, for every connection behind it (carrier NAT shares IPs). */
  GROUP_BUDGET: 480,
  /** Fastest plausible travel between two probes of one id (≈ 250 km/h). */
  MAX_TRAVEL_MPS: 70,
  /** Geohash6 cells are ~1.2 × 0.6 km: their centres can be this far apart. */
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

/** Weighted median; an exact half split takes the midpoint (no lean to a jam). */
function weightedMedian(votes) {
  const sorted = [...votes].sort((a, b) => a.value - b.value);
  const total = sorted.reduce((s, v) => s + v.weight, 0);
  let acc = 0;
  for (let i = 0; i < sorted.length; i++) {
    acc += sorted[i].weight;
    if (Math.abs(acc - total / 2) < 1e-9 && i + 1 < sorted.length) {
      return (sorted[i].value + sorted[i + 1].value) / 2;
    }
    if (acc > total / 2) return sorted[i].value;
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

/** 1 up to FRESH_S, then linearly down to OLD_WEIGHT_MIN at MAX_AGE_S. */
export function ageWeight(ageS) {
  const A = AGGREGATION;
  if (ageS <= A.FRESH_S) return 1;
  const t = Math.min(1, (ageS - A.FRESH_S) / (A.MAX_AGE_S - A.FRESH_S));
  return 1 - t * (1 - A.OLD_WEIGHT_MIN);
}

function charge(map, id, now, windowS) {
  const sent = (map.get(id) || []).filter((t) => t > now - windowS);
  sent.push(now);
  map.set(id, sent);
  return sent.length;
}

export class ProbeAggregator {
  constructor() {
    this.segments = new Map();
    this.keys = new Map();
    this.sources = new Map();
    this.groups = new Map();
    this.states = new Map();
    this.baseline = new Map();
    this.lastPruneAt = 0;
  }

  /**
   * @param {import('./probe-aggregator').ProbeSample} probe
   * @param {number} now epoch seconds
   * @returns {import('./probe-aggregator').IngestResult}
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

    if (probe.source != null) {
      const sent = charge(this.sources, probe.source, now, A.FRESH_S);
      if (sent > A.SOURCE_BUDGET) {
        return {
          accepted: false,
          reason: 'budget',
          disconnect: sent > A.SOURCE_DISCONNECT,
          state: null,
        };
      }
    }
    if (probe.sourceGroup != null) {
      if (charge(this.groups, probe.sourceGroup, now, A.FRESH_S) > A.GROUP_BUDGET) {
        return { accepted: false, reason: 'budget', state: null };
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
      (e) => e.timestamp > now - A.MAX_AGE_S,
    );
    entries.push({
      key: probe.key,
      speedMph: probe.speedMph,
      timestamp: probe.timestamp,
      relay: probe.origin === 'relay',
    });
    this.segments.set(probe.segmentId, entries);

    this.prune(now);
    return { accepted: true, state: this.recompute(probe.segmentId, now) };
  }

  recompute(segmentId, now) {
    const A = AGGREGATION;
    const all = (this.segments.get(segmentId) || []).filter((e) => e.timestamp > now - A.MAX_AGE_S);
    const votesOf = (entries) => {
      const byKey = new Map();
      for (const e of entries) {
        const v = byKey.get(e.key) || { speeds: [], newest: -Infinity, relay: e.relay };
        v.speeds.push(e.speedMph);
        v.newest = Math.max(v.newest, e.timestamp);
        byKey.set(e.key, v);
      }
      return [...byKey.entries()].map(([key, v]) => {
        const info = this.keys.get(key);
        const young = !info || now - info.firstSeen < A.YOUNG_KEY_S;
        const weight =
          (young ? A.YOUNG_WEIGHT : 1) * (v.relay ? A.RELAY_WEIGHT : 1) * ageWeight(now - v.newest);
        return { value: median(v.speeds), weight, relay: v.relay };
      });
    };
    const weightOf = (vs) => vs.reduce((s, v) => s + v.weight, 0);

    let votes = votesOf(all.filter((e) => e.timestamp > now - A.FRESH_S));
    if (weightOf(votes) < A.QUORUM) votes = votesOf(all);
    if (votes.length === 0) {
      this.states.delete(segmentId);
      return null;
    }

    const speed = weightedMedian(votes);
    const level = classifyCongestion(speed);
    const jam = level === 'congested' || level === 'stopped';
    const required =
      jam && this.baseline.get(segmentId) === 'free_flow' ? A.STRONG_QUORUM : A.QUORUM;
    const meshWeight = weightOf(votes.filter((v) => !v.relay));
    const confirmed = weightOf(votes) >= required && (!jam || meshWeight >= A.MESH_WEIGHT_FOR_JAM);

    const state = {
      segmentId,
      avgSpeedMph: Math.round(speed * 10) / 10,
      sampleCount: votes.length,
      congestionLevel: level,
      lastUpdated: now,
      confirmed,
    };
    this.states.set(segmentId, state);
    if (confirmed) this.baseline.set(segmentId, level);
    return state;
  }

  prune(now) {
    const A = AGGREGATION;
    if (now - this.lastPruneAt < 30) return;
    this.lastPruneAt = now;
    for (const [segmentId, entries] of this.segments) {
      if (!entries.some((e) => e.timestamp > now - A.MAX_AGE_S)) {
        this.segments.delete(segmentId);
        this.states.delete(segmentId);
        this.baseline.delete(segmentId);
      }
    }
    for (const [key, info] of this.keys) {
      if (info.lastSeen < now - A.MAX_AGE_S) this.keys.delete(key);
    }
    for (const map of [this.sources, this.groups]) {
      for (const [id, sent] of map) {
        if (sent[sent.length - 1] < now - A.FRESH_S) map.delete(id);
      }
    }
  }

  /** The segment's latest state, confirmed or not. */
  get(segmentId) {
    return this.states.get(segmentId);
  }

  /** Confirmed states only: the ones routing and ETAs may use. */
  all() {
    return [...this.states.values()].filter((s) => s.confirmed);
  }

  /** Below-quorum states, for a dimmed "unconfirmed" display only. */
  unconfirmed() {
    return [...this.states.values()].filter((s) => !s.confirmed);
  }

  clear() {
    for (const map of [
      this.segments,
      this.keys,
      this.sources,
      this.groups,
      this.states,
      this.baseline,
    ]) {
      map.clear();
    }
  }
}
