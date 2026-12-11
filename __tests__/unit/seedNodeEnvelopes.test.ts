/**
 * Contract: envelopes signed by the app's own code are accepted by the seed
 * node (seed-node/envelopes.js), and tampered ones refused. The node re-checks
 * signatures with its own copy of the payload rules, so a change to the app's
 * signing payload must fail here before it silently splits the two.
 */
import { createSignedIncident } from '../../src/services/traffic/incidentReportService';
import { toIncidentWire } from '../../src/services/traffic/incidentWire';
import { voteSigningPayload } from '../../src/services/traffic/incidentVotes';
import { getEphemeralKeypair } from '../../src/services/identity/ephemeralIdentity';
import { sign } from '../../src/services/identity/signing';
// @ts-expect-error plain JS module of the seed node package
import { checkIncident, checkVote } from '../../seed-node/envelopes.js';

async function appIncident() {
  // Paris: geohash6 is derived by the app itself.
  return toIncidentWire(await createSignedIncident(48.8566, 2.3522, 'accident', 'two cars'));
}

async function appVote(incidentId: string, kind: 'still' | 'gone') {
  const { privateKey, publicKey } = getEphemeralKeypair('traffic');
  const unsigned = { incidentId, kind, voterPubkey: publicKey, castAt: Date.now() };
  const signature = await sign(voteSigningPayload(unsigned), privateKey);
  return {
    t: 'iv',
    i: incidentId,
    k: kind === 'still' ? 's' : 'g',
    pk: publicKey,
    at: unsigned.castAt,
    s: signature,
  };
}

it('accepts an incident signed by the app and refuses a tampered one', async () => {
  const wire = await appIncident();
  expect(checkIncident(wire, Date.now())).toBeNull();
  expect(checkIncident({ ...wire, d: 'three cars' }, Date.now())).toBe('signature');
  expect(checkIncident({ ...wire, la: wire.la + 0.5 }, Date.now())).toBe('geohash');
  expect(checkIncident(wire, wire.ra + 3 * 3_600_000)).toBe('expired');
});

it('accepts votes signed by the app and refuses a flipped one', async () => {
  const incident = await appIncident();
  for (const kind of ['still', 'gone'] as const) {
    const vote = await appVote(incident.i, kind);
    expect(checkVote(vote, incident, Date.now())).toBeNull();
    expect(checkVote({ ...vote, k: kind === 'still' ? 'g' : 's' }, incident, Date.now())).toBe(
      'signature',
    );
  }
  expect(checkVote(await appVote(incident.i, 'gone'), undefined, Date.now())).toBe('unknown');
});
