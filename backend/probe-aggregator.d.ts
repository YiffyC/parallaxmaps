/** Types for probe-aggregator.js (shared by the worklet and the app). */

export declare const PROBE_PROTOCOL_VERSION: number;

export declare const AGGREGATION: Readonly<{
  MAX_SPEED_MPH: number;
  MAX_FUTURE_S: number;
  MAX_AGE_S: number;
  FRESH_S: number;
  OLD_WEIGHT_MIN: number;
  QUORUM: number;
  STRONG_QUORUM: number;
  YOUNG_KEY_S: number;
  YOUNG_WEIGHT: number;
  RELAY_WEIGHT: number;
  MESH_WEIGHT_FOR_JAM: number;
  SOURCE_BUDGET: number;
  SOURCE_DISCONNECT: number;
  GROUP_BUDGET: number;
  MAX_TRAVEL_MPS: number;
  TRAVEL_SLACK_M: number;
}>;

export type CongestionLevel = 'free_flow' | 'slow' | 'congested' | 'stopped';

export interface ProbeSample {
  segmentId: string;
  geohash6: string;
  speedMph: number;
  /** Epoch seconds. */
  timestamp: number;
  /** Rotating probe id (or relay event key): one vote. */
  key: string;
  /** What the per-source budget is charged to (a mesh connection). */
  source?: string | null;
  /** What the per-IP budget is charged to. */
  sourceGroup?: string | null;
  /** `relay` (Nostr) votes weigh less and never confirm a jam alone. */
  origin?: 'mesh' | 'relay';
  /** Sender's probe protocol version (absent = 1). */
  version?: number;
}

export type RejectReason = 'invalid' | 'future' | 'stale' | 'teleport' | 'budget';

export interface AggregatedState {
  segmentId: string;
  avgSpeedMph: number;
  /** Distinct voters. */
  sampleCount: number;
  congestionLevel: CongestionLevel;
  lastUpdated: number;
  /** Below quorum: display only, never routing or ETAs. */
  confirmed: boolean;
}

export interface IngestResult {
  accepted: boolean;
  reason?: RejectReason;
  /** The source exceeded SOURCE_DISCONNECT: drop the connection. */
  disconnect?: boolean;
  state: AggregatedState | null;
}

export declare function geohashCenter(hash: string): { lat: number; lng: number } | null;
export declare function classifyCongestion(avgSpeedMph: number): CongestionLevel;
export declare function ageWeight(ageS: number): number;

export declare class ProbeAggregator {
  ingest(probe: ProbeSample, now: number): IngestResult;
  get(segmentId: string): AggregatedState | undefined;
  all(): AggregatedState[];
  unconfirmed(): AggregatedState[];
  clear(): void;
}
