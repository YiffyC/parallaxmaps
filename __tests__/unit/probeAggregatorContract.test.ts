/**
 * Worklet ↔ app aggregation contract.
 *
 * Mesh probes are aggregated in the Bare worklet (`backend/probe-aggregator.mjs`)
 * and relay probes in the app (`probeAggregation.ts`). Two copies of the same
 * Sybil rules: a drift would make the same road look jammed on one path and
 * clear on the other. This replays one scenario through both under Node.
 */
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';

import {
  AGGREGATION,
  ProbeAggregator,
  type ProbeSample,
} from '../../src/services/traffic/probeAggregation';

const SCRIPT = resolve(__dirname, '../../scripts/replay-probe-aggregator.mjs');
const NOW = 1_800_000_000;

function scenario(): Array<{ probe: ProbeSample; now: number }> {
  const steps: Array<{ probe: ProbeSample; now: number }> = [];
  const add = (over: Partial<ProbeSample>, now: number) =>
    steps.push({
      probe: {
        segmentId: 'u09tvw',
        geohash6: 'u09tvw',
        speedMph: 40,
        timestamp: now,
        key: 'k',
        source: null,
        ...over,
      },
      now,
    });
  // Free flow from three cars, then a jam that needs the strong quorum.
  for (const t of [NOW - 200, NOW])
    for (let i = 0; i < 3; i++) add({ key: `f${i}`, speedMph: 50 }, t);
  for (const t of [NOW + 300, NOW + 400])
    for (let i = 0; i < 5; i++) add({ key: `j${i}`, speedMph: 2 }, t);
  // A flooding connection with a fresh id every probe.
  for (let i = 0; i < AGGREGATION.SOURCE_DISCONNECT + 2; i++) {
    add({ key: `spam${i}`, segmentId: 'u09tvy', geohash6: 'u09tvy', source: 'conn:9' }, NOW + 410);
  }
  // Bounds: teleport, future, stale, impossible speed, tie at the median.
  add({ key: 'f0', geohash6: 'u05kq4', segmentId: 'u05kq4' }, NOW + 420);
  add({ key: 'x', timestamp: NOW + 600 }, NOW + 420);
  add({ key: 'x', timestamp: NOW }, NOW + 420);
  add({ key: 'x', speedMph: 300 }, NOW + 420);
  for (const t of [NOW + 430, NOW + 500]) {
    add({ key: 't0', speedMph: 60, segmentId: 'tie', geohash6: 'u09tvw' }, t);
    add({ key: 't1', speedMph: 20, segmentId: 'tie', geohash6: 'u09tvw' }, t);
    add({ key: 't2', speedMph: 60, segmentId: 'tie', geohash6: 'u09tvw' }, t);
    add({ key: 't3', speedMph: 20, segmentId: 'tie', geohash6: 'u09tvw' }, t);
  }
  return steps;
}

describe('probe aggregator contract (worklet vs app)', () => {
  it('produces identical results and constants', () => {
    const steps = scenario();
    const worklet = JSON.parse(
      execFileSync(process.execPath, [SCRIPT], { input: JSON.stringify(steps) }).toString(),
    );

    const agg = new ProbeAggregator();
    const app = steps.map(({ probe, now }) => agg.ingest(probe, now));

    expect(worklet.constants).toEqual({ ...AGGREGATION });
    expect(worklet.results).toEqual(JSON.parse(JSON.stringify(app)));
    expect(worklet.final).toEqual(agg.all());
    // The scenario exercises every rule.
    const reasons = new Set(app.map((r) => r.reason).filter(Boolean));
    expect([...reasons].sort()).toEqual(['budget', 'future', 'invalid', 'stale', 'teleport']);
    expect(app.some((r) => r.disconnect)).toBe(true);
    expect(agg.get('u09tvw')?.congestionLevel).toBe('stopped');
    expect(agg.get('tie')?.avgSpeedMph).toBe(40);
  });
});
