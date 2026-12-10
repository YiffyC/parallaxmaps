#!/usr/bin/env node
/**
 * Replay a probe scenario through the worklet aggregator and print the results
 * as JSON. Used by __tests__/unit/probeAggregatorContract.test.ts to check that
 * backend/probe-aggregator.mjs and src/services/traffic/probeAggregation.ts agree.
 *
 * Usage: node scripts/replay-probe-aggregator.mjs < scenario.json
 *   scenario: [{ probe: {...}, now: <epoch s> }, ...]
 */
import { readFileSync } from 'node:fs';
import { AGGREGATION, ProbeAggregator } from '../backend/probe-aggregator.mjs';

const steps = JSON.parse(readFileSync(0, 'utf8'));
const agg = new ProbeAggregator();
const results = steps.map(({ probe, now }) => agg.ingest(probe, now));
process.stdout.write(JSON.stringify({ constants: AGGREGATION, results, final: agg.all() }));
