import {
  AGGREGATION,
  ProbeAggregator,
  type ProbeSample,
} from '../../src/services/traffic/probeAggregation';

const NOW = 1_800_000_000;
const SEG = 'u09tvw';

function probe(over: Partial<ProbeSample> = {}): ProbeSample {
  return {
    segmentId: SEG,
    geohash6: SEG,
    speedMph: 40,
    timestamp: NOW,
    key: 'k1',
    source: null,
    ...over,
  };
}

/**
 * n distinct keys that count as full votes at NOW: first seen 200 s earlier,
 * then reporting again at NOW.
 */
function seedKeys(agg: ProbeAggregator, n: number, speedMph: number, prefix = 'car') {
  for (let i = 0; i < n; i++) {
    agg.ingest(probe({ key: `${prefix}${i}`, speedMph, timestamp: NOW - 200 }), NOW - 200);
  }
  for (let i = 0; i < n; i++) {
    agg.ingest(probe({ key: `${prefix}${i}`, speedMph, timestamp: NOW }), NOW);
  }
}

describe('ProbeAggregator — physical bounds', () => {
  it('rejects impossible speed, future and stale timestamps', () => {
    const agg = new ProbeAggregator();
    expect(agg.ingest(probe({ speedMph: 200 }), NOW).reason).toBe('invalid');
    expect(agg.ingest(probe({ speedMph: -1 }), NOW).reason).toBe('invalid');
    expect(agg.ingest(probe({ timestamp: NOW + 120 }), NOW).reason).toBe('future');
    expect(agg.ingest(probe({ timestamp: NOW - 400 }), NOW).reason).toBe('stale');
    expect(agg.ingest(probe({ key: '' }), NOW).reason).toBe('invalid');
  });

  it('rejects a key that jumps further than a car can drive', () => {
    const agg = new ProbeAggregator();
    expect(agg.ingest(probe({ geohash6: 'u09tvw', timestamp: NOW - 10 }), NOW).accepted).toBe(true);
    // Paris → Lyon (~390 km) ten seconds later.
    const jump = agg.ingest(probe({ geohash6: 'u05kq4', segmentId: 'u05kq4' }), NOW);
    expect(jump.reason).toBe('teleport');
  });

  it('accepts a key moving at highway speed into the next cell', () => {
    const agg = new ProbeAggregator();
    agg.ingest(probe({ geohash6: 'u09tvw', timestamp: NOW - 60 }), NOW);
    expect(agg.ingest(probe({ geohash6: 'u09tvy', segmentId: 'u09tvy' }), NOW).accepted).toBe(true);
  });
});

describe('ProbeAggregator — budget per source', () => {
  it('drops a source past the budget and asks to disconnect it past the limit', () => {
    const agg = new ProbeAggregator();
    const results = [];
    for (let i = 0; i < AGGREGATION.SOURCE_DISCONNECT + 1; i++) {
      // A different key every probe: rotation does not reset the budget.
      results.push(agg.ingest(probe({ key: `fake${i}`, source: 'conn-7' }), NOW));
    }
    expect(results[AGGREGATION.SOURCE_BUDGET - 1].accepted).toBe(true);
    expect(results[AGGREGATION.SOURCE_BUDGET].reason).toBe('budget');
    expect(results[AGGREGATION.SOURCE_BUDGET].disconnect).toBe(false);
    expect(results[AGGREGATION.SOURCE_DISCONNECT].disconnect).toBe(true);
  });

  it('charges each source separately', () => {
    const agg = new ProbeAggregator();
    for (let i = 0; i < AGGREGATION.SOURCE_BUDGET; i++) {
      agg.ingest(probe({ key: `a${i}`, source: 'conn-a' }), NOW);
    }
    expect(agg.ingest(probe({ key: 'b', source: 'conn-b' }), NOW).accepted).toBe(true);
  });
});

describe('ProbeAggregator — votes and quorum', () => {
  it('publishes nothing below the quorum', () => {
    const agg = new ProbeAggregator();
    seedKeys(agg, AGGREGATION.QUORUM - 1, 40);
    expect(agg.get(SEG)).toBeUndefined();
  });

  it('gives one vote per key: one slow car sampling often does not outvote three', () => {
    const agg = new ProbeAggregator();
    seedKeys(agg, 3, 45);
    let last = null;
    for (let i = 0; i < 30; i++) {
      last = agg.ingest(probe({ key: 'slowpoke', speedMph: 4, timestamp: NOW - i }), NOW).state;
    }
    expect(last?.congestionLevel).toBe('free_flow');
    expect(last?.sampleCount).toBe(4);
  });

  it('counts young keys as half a vote', () => {
    const agg = new ProbeAggregator();
    // Five keys all first seen just now: 2.5 votes, below a quorum of 3.
    for (let i = 0; i < 5; i++) agg.ingest(probe({ key: `new${i}` }), NOW);
    expect(agg.get(SEG)).toBeUndefined();
    // Two minutes later the same keys are mature.
    const state = agg.ingest(probe({ key: 'new0', timestamp: NOW + 120 }), NOW + 120).state;
    expect(state?.sampleCount).toBe(5);
  });

  it('takes the midpoint on a tie instead of leaning towards a jam', () => {
    const agg = new ProbeAggregator();
    seedKeys(agg, 2, 50, 'free');
    seedKeys(agg, 2, 2, 'jam');
    // 50 and 2 split the vote evenly: 26 mph, slow, not stopped.
    expect(agg.get(SEG)?.avgSpeedMph).toBe(26);
  });

  it('withholds a jam on a free segment until STRONG_QUORUM keys report it', () => {
    const agg = new ProbeAggregator();
    seedKeys(agg, 3, 50, 'free');
    expect(agg.get(SEG)?.congestionLevel).toBe('free_flow');

    // Later, only standstill reports in the recent window.
    const t0 = NOW + 400;
    const report = (key: string, t: number) =>
      agg.ingest(probe({ key, speedMph: 2, timestamp: t }), t);
    for (let i = 0; i < 4; i++) report(`jam${i}`, t0 - 100);
    for (let i = 0; i < 4; i++) report(`jam${i}`, t0);
    // Four agreeing keys reach QUORUM but not STRONG_QUORUM; resending does
    // not lower the bar.
    expect(agg.get(SEG)).toBeUndefined();
    report('jam0', t0 + 5);
    expect(agg.get(SEG)).toBeUndefined();

    report('jam4', t0 - 90);
    report('jam4', t0 + 10);
    expect(agg.get(SEG)?.congestionLevel).toBe('stopped');
    expect(agg.get(SEG)?.sampleCount).toBe(5);
  });

  it('publishes a jam on a segment with no history at the normal quorum', () => {
    const agg = new ProbeAggregator();
    seedKeys(agg, AGGREGATION.QUORUM, 2, 'jam');
    expect(agg.get(SEG)?.congestionLevel).toBe('stopped');
  });

  it('looks back further on a quiet segment to reach the quorum', () => {
    const agg = new ProbeAggregator();
    agg.ingest(probe({ key: 'a', timestamp: NOW - 800 }), NOW - 800);
    agg.ingest(probe({ key: 'b', timestamp: NOW - 700 }), NOW - 700);
    const { state } = agg.ingest(probe({ key: 'c', timestamp: NOW - 100 }), NOW);
    // 'c' is young (0.5): 2.5 < 3 even with the sparse window.
    expect(state).toBeNull();
    const later = agg.ingest(probe({ key: 'c', timestamp: NOW }), NOW + 61).state;
    expect(later?.sampleCount).toBe(3);
  });

  it('drops a segment once all its probes have aged out', () => {
    const agg = new ProbeAggregator();
    seedKeys(agg, 3, 40);
    expect(agg.get(SEG)).toBeDefined();
    agg.ingest(probe({ segmentId: 'other', key: 'x', timestamp: NOW + 1000 }), NOW + 1000);
    expect(agg.get(SEG)).toBeUndefined();
  });
});
