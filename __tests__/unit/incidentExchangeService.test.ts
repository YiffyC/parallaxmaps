jest.mock('react-native-mmkv', () => ({
  MMKV: jest.fn().mockImplementation(() => ({
    getString: jest.fn(),
    getNumber: jest.fn(),
    set: jest.fn(),
    delete: jest.fn(),
  })),
}));

jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(),
  setItemAsync: jest.fn(),
  deleteItemAsync: jest.fn(),
}));

jest.mock('expo-crypto', () => ({
  randomUUID: jest.fn(() => '00000000000000000000000000000000'),
}));

jest.mock('../../src/services/traffic/hyperswarmBridge', () => ({
  publishIncident: jest.fn(),
  isStarted: jest.fn(),
  onIncident: jest.fn(() => jest.fn()),
}));

jest.mock('../../src/services/traffic/nostrFallback', () => ({
  publishIncidentWire: jest.fn(() => Promise.resolve()),
  getConnectedRelayCount: jest.fn(),
  onIncident: jest.fn(() => jest.fn()),
}));

jest.mock('../../src/services/traffic/topicManager', () => ({
  isLiveTrafficActive: jest.fn(() => false),
}));

jest.mock('../../src/services/sync/offlineQueue', () => ({ enqueue: jest.fn() }));

jest.mock('../../src/services/identity/keypair', () => ({ getOrCreateKeypair: jest.fn() }));

import { schnorr } from '@noble/curves/secp256k1';
import { sign } from '../../src/services/identity/signing';
import { encode as geohashEncode } from '../../src/utils/geohash';
import {
  encodeIncidentWire,
  incidentSigningPayload,
} from '../../src/services/traffic/incidentWire';
import { getOrCreateKeypair } from '../../src/services/identity/keypair';
import {
  isStarted,
  publishIncident as hyperswarmPublishIncident,
} from '../../src/services/traffic/hyperswarmBridge';
import {
  getConnectedRelayCount,
  publishIncidentWire as nostrPublishIncident,
} from '../../src/services/traffic/nostrFallback';
import {
  INCIDENT_LIFETIME,
  encodeVoteWire,
  voteSigningPayload,
  type IncidentVote,
  type IncidentVoteKind,
} from '../../src/services/traffic/incidentVotes';
import { enqueue } from '../../src/services/sync/offlineQueue';
import { useTrafficStore } from '../../src/stores/trafficStore';
import { storage } from '../../src/services/storage/mmkv';
import {
  canVoteOn,
  receiveIncidentWire,
  reportIncident,
  republishIncidents,
  resetIncidentExchangeState,
  voteOnIncident,
} from '../../src/services/traffic/incidentExchangeService';
import type { TrafficIncident } from '../../src/models/traffic';

let privateKey: Uint8Array;
let publicKey: string;

function freshKeypair(): void {
  privateKey = schnorr.utils.randomPrivateKey();
  publicKey = bytesToHex(schnorr.getPublicKey(privateKey));
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function hexToBytes(hex: string): Uint8Array {
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < hex.length; i += 2) {
    bytes[i / 2] = parseInt(hex.substring(i, i + 2), 16);
  }
  return bytes;
}

async function signedIncident(overrides: Partial<TrafficIncident> = {}): Promise<TrafficIncident> {
  const lat = 40.7;
  const lng = -74.0;
  const now = Date.now();
  const base = {
    id: `id-${Math.random().toString(36).slice(2, 8)}`,
    reporterPubkey: publicKey,
    lat,
    lng,
    geohash6: geohashEncode(lat, lng, 6),
    type: 'hazard' as const,
    description: 'debris',
    reportedAt: now,
    expiresAt: now + 3_600_000,
    ...overrides,
  };
  const signatureHex = await sign(incidentSigningPayload(base), privateKey);
  return { ...base, signature: hexToBytes(signatureHex) };
}

beforeEach(() => {
  jest.clearAllMocks();
  resetIncidentExchangeState();
  freshKeypair();
  (getOrCreateKeypair as jest.Mock).mockResolvedValue({ privateKey, publicKey });
  (isStarted as jest.Mock).mockReturnValue(false);
  (getConnectedRelayCount as jest.Mock).mockReturnValue(0);
  useTrafficStore.setState({ incidents: [], swarmPeerCount: 0 });
});

describe('incident receipt', () => {
  it('accepts and persists a valid incident', async () => {
    const incident = await signedIncident();

    expect(receiveIncidentWire(encodeIncidentWire(incident))).toBe(true);
    expect(useTrafficStore.getState().incidents).toHaveLength(1);
    expect(storage.set).toHaveBeenCalledWith('traffic_incidents', expect.any(String));
  });

  it('rejects a duplicate incident id', async () => {
    const incident = await signedIncident();
    receiveIncidentWire(encodeIncidentWire(incident));

    expect(receiveIncidentWire(encodeIncidentWire(incident))).toBe(false);
    expect(useTrafficStore.getState().incidents).toHaveLength(1);
  });

  it('rejects an invalid signature', async () => {
    const incident = await signedIncident();
    incident.signature[0] ^= 0xff;

    expect(receiveIncidentWire(encodeIncidentWire(incident))).toBe(false);
    expect(useTrafficStore.getState().incidents).toHaveLength(0);
  });

  it('rejects an expired incident', async () => {
    const incident = await signedIncident({ expiresAt: Date.now() - 1_000 });
    expect(receiveIncidentWire(encodeIncidentWire(incident))).toBe(false);
  });

  it('drops police checks (not reportable in France)', async () => {
    const incident = await signedIncident({ type: 'police' });
    expect(receiveIncidentWire(encodeIncidentWire(incident))).toBe(false);
    expect(useTrafficStore.getState().incidents).toHaveLength(0);
  });

  it('rejects a geohash that does not match the coordinates', async () => {
    const incident = await signedIncident({ lat: 41.5 });
    expect(receiveIncidentWire(encodeIncidentWire(incident))).toBe(false);
  });

  it('rejects an over-long description', async () => {
    const incident = await signedIncident({ description: 'x'.repeat(201) });
    expect(receiveIncidentWire(encodeIncidentWire(incident))).toBe(false);
  });

  it('rate-limits rapid reports from the same reporter', async () => {
    const first = await signedIncident();
    const second = await signedIncident();

    expect(receiveIncidentWire(encodeIncidentWire(first))).toBe(true);
    expect(receiveIncidentWire(encodeIncidentWire(second))).toBe(false);
    expect(useTrafficStore.getState().incidents).toHaveLength(1);
  });
});

describe('incident reporting transport selection', () => {
  it('broadcasts over Hyperswarm when enough peers are present', async () => {
    (isStarted as jest.Mock).mockReturnValue(true);
    useTrafficStore.setState({ swarmPeerCount: 5 });

    await reportIncident(40.7, -74.0, 'hazard', 'debris');

    expect(hyperswarmPublishIncident).toHaveBeenCalledTimes(1);
    expect(nostrPublishIncident).not.toHaveBeenCalled();
    expect(enqueue).not.toHaveBeenCalled();
  });

  it('falls back to Nostr when the swarm has too few peers', async () => {
    (isStarted as jest.Mock).mockReturnValue(false);
    (getConnectedRelayCount as jest.Mock).mockReturnValue(2);

    await reportIncident(40.7, -74.0, 'hazard', 'debris');

    expect(hyperswarmPublishIncident).not.toHaveBeenCalled();
    expect(nostrPublishIncident).toHaveBeenCalledTimes(1);
    expect(enqueue).not.toHaveBeenCalled();
  });

  it('enqueues for replay when no transport is available', async () => {
    await reportIncident(40.7, -74.0, 'hazard', 'debris');

    expect(hyperswarmPublishIncident).not.toHaveBeenCalled();
    expect(nostrPublishIncident).not.toHaveBeenCalled();
    expect(enqueue).toHaveBeenCalledWith({ type: 'incident', payload: expect.any(String) });
  });
});

/** A vote signed by a fresh throwaway key (another car). */
async function signedVote(
  incidentId: string,
  kind: IncidentVoteKind,
  castAt = Date.now(),
): Promise<IncidentVote> {
  const key = schnorr.utils.randomPrivateKey();
  const unsigned = {
    incidentId,
    kind,
    voterPubkey: bytesToHex(schnorr.getPublicKey(key)),
    castAt,
  };
  return { ...unsigned, signature: await sign(voteSigningPayload(unsigned), key) };
}

function visible(id: string): TrafficIncident | undefined {
  return useTrafficStore.getState().incidents.find((i) => i.id === id);
}

describe('incident lifetime and votes', () => {
  it('fades an unconfirmed incident after UNCONFIRMED_MS, not 2 h', async () => {
    const incident = await signedIncident({ expiresAt: Date.now() + 2 * 3_600_000 });
    receiveIncidentWire(encodeIncidentWire(incident));
    expect(visible(incident.id)?.expiresAt).toBe(
      incident.reportedAt + INCIDENT_LIFETIME.UNCONFIRMED_MS,
    );
  });

  it('never trusts an expiresAt beyond the maximum lifetime (it is unsigned)', async () => {
    const incident = await signedIncident({ expiresAt: Date.now() + 48 * 3_600_000 });
    receiveIncidentWire(encodeIncidentWire(incident));
    const later = await signedVote(incident.id, 'still', incident.reportedAt + 110 * 60_000);
    jest.spyOn(Date, 'now').mockReturnValue(incident.reportedAt + 110 * 60_000);
    receiveIncidentWire(encodeVoteWire(later));
    jest.restoreAllMocks();
    expect(visible(incident.id)?.expiresAt).toBe(
      incident.reportedAt + INCIDENT_LIFETIME.MAX_LIFETIME_MS,
    );
  });

  it('extends on "still there" and clears after two "gone" votes', async () => {
    const incident = await signedIncident({ expiresAt: Date.now() + 2 * 3_600_000 });
    receiveIncidentWire(encodeIncidentWire(incident));

    const still = await signedVote(incident.id, 'still', incident.reportedAt + 30 * 60_000);
    // Half an hour later, a passing car confirms it.
    jest.spyOn(Date, 'now').mockReturnValue(still.castAt + 1_000);
    expect(receiveIncidentWire(encodeVoteWire(still))).toBe(true);
    expect(visible(incident.id)?.expiresAt).toBe(still.castAt + INCIDENT_LIFETIME.UNCONFIRMED_MS);

    const gone1 = await signedVote(incident.id, 'gone', still.castAt + 1);
    receiveIncidentWire(encodeVoteWire(gone1));
    expect(visible(incident.id)).toBeDefined();
    // The same vote again counts once.
    expect(receiveIncidentWire(encodeVoteWire(gone1))).toBe(false);

    const gone2 = await signedVote(incident.id, 'gone', still.castAt + 2);
    receiveIncidentWire(encodeVoteWire(gone2));
    expect(visible(incident.id)).toBeUndefined();
    jest.restoreAllMocks();
  });

  it('lets a later "still there" outweigh earlier "gone" votes', async () => {
    const incident = await signedIncident();
    receiveIncidentWire(encodeIncidentWire(incident));
    const t = incident.reportedAt;
    for (const vote of [
      await signedVote(incident.id, 'gone', t + 1_000),
      await signedVote(incident.id, 'still', t + 2_000),
      await signedVote(incident.id, 'gone', t + 3_000),
    ]) {
      receiveIncidentWire(encodeVoteWire(vote));
    }
    expect(visible(incident.id)).toBeDefined();
  });

  it('rejects a forged vote and a vote on an unknown incident', async () => {
    const incident = await signedIncident();
    receiveIncidentWire(encodeIncidentWire(incident));
    const vote = await signedVote(incident.id, 'gone');
    expect(receiveIncidentWire(encodeVoteWire({ ...vote, kind: 'still' }))).toBe(false);
    expect(receiveIncidentWire(encodeVoteWire({ ...vote, incidentId: 'nope' }))).toBe(false);
  });

  it('casts one vote per incident, and never asks about our own report', async () => {
    (getConnectedRelayCount as jest.Mock).mockReturnValue(1);
    const mine = await reportIncident(40.7, -74.0, 'hazard', '');
    expect(canVoteOn(mine.id)).toBe(false);

    const theirs = await signedIncident();
    receiveIncidentWire(encodeIncidentWire(theirs));
    expect(canVoteOn(theirs.id)).toBe(true);
    expect(await voteOnIncident(theirs.id, 'still')).toBe(true);
    expect(canVoteOn(theirs.id)).toBe(false);
    expect(await voteOnIncident(theirs.id, 'gone')).toBe(false);
    const sent = (nostrPublishIncident as jest.Mock).mock.calls.map((c) => JSON.parse(c[0]).t);
    expect(sent).toEqual(['i', 'iv']);
  });
});

describe('incident republishing', () => {
  it('republishes held incidents with their votes, newest first', async () => {
    (getConnectedRelayCount as jest.Mock).mockReturnValue(1);
    const incident = await signedIncident();
    receiveIncidentWire(encodeIncidentWire(incident));
    receiveIncidentWire(encodeVoteWire(await signedVote(incident.id, 'gone')));
    (nostrPublishIncident as jest.Mock).mockClear();

    expect(republishIncidents()).toBe(1);
    const sent = (nostrPublishIncident as jest.Mock).mock.calls.map((c) => JSON.parse(c[0]));
    expect(sent.map((m) => m.t)).toEqual(['i', 'iv']);
    expect(sent[0].i).toBe(incident.id);
  });

  it('does not queue a republish when no transport is up', async () => {
    const incident = await signedIncident();
    receiveIncidentWire(encodeIncidentWire(incident));
    republishIncidents();
    expect(enqueue).not.toHaveBeenCalled();
  });

  it('accepts a republished batch from one reporter, minutes apart, all at once', async () => {
    const first = await signedIncident({ reportedAt: Date.now() - 10 * 60_000 });
    const second = await signedIncident();
    expect(receiveIncidentWire(encodeIncidentWire(first))).toBe(true);
    expect(receiveIncidentWire(encodeIncidentWire(second))).toBe(true);
  });
});
