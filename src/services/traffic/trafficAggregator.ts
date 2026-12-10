import type { TrafficProbe, AggregatedTrafficState } from '../../models/traffic';
import { ProbeAggregator, type IngestResult } from './probeAggregation';

/**
 * App-side aggregation of probes that reach React Native directly (the Nostr
 * relay fallback). Mesh probes are aggregated in the worklet by the same module
 * (backend/probe-aggregator.js). Everything here is a relay vote: it weighs
 * less, and relay votes alone never confirm a jam.
 */
const aggregator = new ProbeAggregator();

function hex(bytes: Uint8Array | number[] | string | undefined): string {
  if (typeof bytes === 'string') return bytes;
  if (!bytes) return '';
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Ingest one relay probe. `eventKey` (the relay event's pubkey) is the vote
 * when the probe has no id. No per-source budget: relay keys are free and the
 * relay is shared by everyone, so spam is priced by proof of work instead
 * (nostrFallback.ts).
 */
export function ingestProbeDetailed(
  probe: TrafficProbe,
  eventKey: string | null = null,
  now: number = Math.floor(Date.now() / 1000),
): IngestResult {
  const key = hex(probe.probeId) || eventKey || '';
  return aggregator.ingest(
    {
      segmentId: probe.segmentId,
      geohash6: probe.geohash6,
      speedMph: probe.speedMph,
      timestamp: probe.timestamp,
      key,
      origin: 'relay',
    },
    now,
  );
}

/** The confirmed state after this probe; null below quorum (never routed on). */
export function ingestProbe(
  probe: TrafficProbe,
  eventKey: string | null = null,
): AggregatedTrafficState | null {
  const { state } = ingestProbeDetailed(probe, eventKey);
  return state?.confirmed ? state : null;
}

export function getSegmentTraffic(segmentId: string): AggregatedTrafficState | undefined {
  const state = aggregator.get(segmentId);
  return state?.confirmed ? state : undefined;
}

export function getAllTrafficStates(): AggregatedTrafficState[] {
  return aggregator.all();
}

export function getTrafficSpeedMap(): Record<string, number> {
  const map: Record<string, number> = {};
  for (const state of aggregator.all()) map[state.segmentId] = state.avgSpeedMph;
  return map;
}

export function clearTrafficData(): void {
  aggregator.clear();
}
