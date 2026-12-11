/**
 * Traffic probe aggregation, shared with the Hyperswarm worklet: the rules and
 * their reasoning live in backend/probe-aggregator.js (one module, two
 * runtimes, so they cannot drift).
 */
export {
  AGGREGATION,
  PROBE_PROTOCOL_VERSION,
  ProbeAggregator,
  ageWeight,
  classifyCongestion,
  geohashCenter,
} from '../../../backend/probe-aggregator.js';
export type {
  AggregatedState,
  IngestResult,
  ProbeSample,
  RejectReason,
} from '../../../backend/probe-aggregator.js';
