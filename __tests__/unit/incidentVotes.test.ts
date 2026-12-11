import {
  INCIDENT_LIFETIME,
  PassedIncidentTracker,
  addVote,
  decodeVoteWire,
  effectiveExpiry,
  encodeVoteWire,
  type IncidentVote,
} from '../../src/services/traffic/incidentVotes';
import type { TrafficIncident } from '../../src/models/traffic';

const T0 = 1_800_000_000_000;

function incident(over: Partial<TrafficIncident> = {}): TrafficIncident {
  return {
    id: 'inc',
    reporterPubkey: 'reporter',
    lat: 0,
    lng: 0,
    geohash6: 's00000',
    type: 'accident',
    description: '',
    reportedAt: T0,
    expiresAt: T0 + 2 * 3_600_000,
    signature: new Uint8Array(),
    ...over,
  };
}

function vote(voter: string, kind: 'still' | 'gone', castAt: number): IncidentVote {
  return { incidentId: 'inc', kind, voterPubkey: voter, castAt, signature: 'ab' };
}

describe('effectiveExpiry', () => {
  it('fades UNCONFIRMED_MS after the report with no vote', () => {
    expect(effectiveExpiry(incident(), [])).toBe(T0 + INCIDENT_LIFETIME.UNCONFIRMED_MS);
  });

  it('extends from the last "still there", capped at the maximum lifetime', () => {
    expect(effectiveExpiry(incident(), [vote('a', 'still', T0 + 600_000)])).toBe(
      T0 + 600_000 + INCIDENT_LIFETIME.UNCONFIRMED_MS,
    );
    expect(effectiveExpiry(incident(), [vote('a', 'still', T0 + 6_000_000)])).toBe(
      T0 + INCIDENT_LIFETIME.MAX_LIFETIME_MS,
    );
  });

  it('honours a shorter expiresAt from the reporter', () => {
    expect(effectiveExpiry(incident({ expiresAt: T0 + 600_000 }), [])).toBe(T0 + 600_000);
  });

  it('clears on GONE_TO_CLEAR distinct "gone" votes since the last "still there"', () => {
    expect(effectiveExpiry(incident(), [vote('a', 'gone', T0 + 1)])).not.toBeNull();
    expect(
      effectiveExpiry(incident(), [vote('a', 'gone', T0 + 1), vote('b', 'gone', T0 + 2)]),
    ).toBeNull();
    expect(
      effectiveExpiry(incident(), [
        vote('a', 'gone', T0 + 1),
        vote('c', 'still', T0 + 2),
        vote('b', 'gone', T0 + 3),
      ]),
    ).not.toBeNull();
  });
});

describe('votes', () => {
  it('keeps one vote per voter, the latest', () => {
    const votes = new Map<string, IncidentVote>();
    expect(addVote(votes, vote('a', 'still', T0 + 10))).toBe('added');
    expect(addVote(votes, vote('a', 'gone', T0 + 5))).toBe('duplicate');
    expect(addVote(votes, vote('a', 'gone', T0 + 20))).toBe('added');
    expect(votes.get('a')?.kind).toBe('gone');
  });

  it('round-trips the wire envelope and refuses anything else', () => {
    const v = vote('a', 'gone', T0);
    expect(decodeVoteWire(encodeVoteWire(v))).toEqual(v);
    expect(decodeVoteWire('{"t":"i"}')).toBeNull();
    expect(decodeVoteWire('{"t":"iv","i":"x","k":"maybe","pk":"a","at":1,"s":"ab"}')).toBeNull();
    expect(decodeVoteWire('not json')).toBeNull();
  });
});

describe('PassedIncidentTracker', () => {
  // Along the equator, 0.001° of longitude ≈ 111 m. Incident at lng 0.01.
  const inc = incident({ lng: 0.01 });
  const at = (lng: number): [number, number] => [lng, 0];

  it('reports an incident once the car has come close and moved away', () => {
    const tracker = new PassedIncidentTracker();
    expect(tracker.update(at(0.005), [inc])).toEqual([]); // 555 m before
    expect(tracker.update(at(0.0095), [inc])).toEqual([]); // 55 m before
    expect(tracker.update(at(0.0101), [inc])).toEqual([]); // just past
    expect(tracker.update(at(0.0112), [inc])).toEqual([inc]); // ~130 m past
    // Asked once only.
    expect(tracker.update(at(0.0095), [inc])).toEqual([]);
    expect(tracker.update(at(0.013), [inc])).toEqual([]);
  });

  it('ignores an incident the car never came close to', () => {
    const tracker = new PassedIncidentTracker();
    expect(tracker.update(at(0.0075), [inc])).toEqual([]); // 278 m
    expect(tracker.update(at(0.005), [inc])).toEqual([]);
    expect(tracker.update(at(0.0), [inc])).toEqual([]);
  });
});
