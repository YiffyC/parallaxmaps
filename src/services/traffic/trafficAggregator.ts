import type { TrafficProbe, AggregatedTrafficState } from '../../models/traffic';
import { ProbeAggregator, type IngestResult } from './probeAggregation';

/**
 * App-side aggregation of probes that reach React Native directly (the Nostr
 * relay fallback). Mesh probes are aggregated in the worklet with the same
 * rules (`backend/probe-aggregator.mjs`). See probeAggregation.ts.
 */
const aggregator = new ProbeAggregator();

function hex(bytes: Uint8Array | number[] | string | undefined): string {
  if (typeof bytes === 'string') return bytes;
  if (!bytes) return '';
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Ingest one probe. `source` is what the per-source budget is charged to (the
 * relay event's pubkey); the probe id, or that pubkey when the probe has none,
 * is its vote.
 */
export function ingestProbeDetailed(
  probe: TrafficProbe,
  source: string | null = null,
  now: number = Math.floor(Date.now() / 1000),
): IngestResult {
  const key = hex(probe.probeId) || source || '';
  return aggregator.ingest(
    {
      segmentId: probe.segmentId,
      geohash6: probe.geohash6,
      speedMph: probe.speedMph,
      timestamp: probe.timestamp,
      key,
      source,
    },
    now,
  );
}

export function ingestProbe(
  probe: TrafficProbe,
  source: string | null = null,
): AggregatedTrafficState | null {
  return ingestProbeDetailed(probe, source).state;
}

export function getSegmentTraffic(segmentId: string): AggregatedTrafficState | undefined {
  return aggregator.get(segmentId);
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
