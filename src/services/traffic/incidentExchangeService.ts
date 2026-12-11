import { createSignedIncident } from './incidentReportService';
import {
  decodeIncidentWire,
  encodeIncidentWire,
  isReportableIncidentType,
  verifyIncident,
} from './incidentWire';
import {
  INCIDENT_LIFETIME,
  addVote,
  decodeVoteWire,
  effectiveExpiry,
  encodeVoteWire,
  isVoteTimely,
  verifyVote,
  voteSigningPayload,
  type IncidentVote,
  type IncidentVoteKind,
} from './incidentVotes';
import {
  isStarted as isSwarmStarted,
  onIncident as onSwarmIncident,
  publishIncident as publishIncidentHyperswarm,
} from './hyperswarmBridge';
import {
  getConnectedRelayCount,
  onIncident as onNostrIncident,
  publishIncidentWire as publishIncidentNostr,
} from './nostrFallback';
import { isLiveTrafficActive } from './topicManager';
import { useTrafficStore } from '../../stores/trafficStore';
import { storage } from '../storage/mmkv';
import { enqueue } from '../sync/offlineQueue';
import { getEphemeralKeypair } from '../identity/ephemeralIdentity';
import { sign } from '../identity/signing';
import { MIN_PEER_THRESHOLD } from '../../models/traffic';
import type { IncidentType, TrafficIncident } from '../../models/traffic';
import { encode as geohashEncode } from '../../utils/geohash';

/**
 * Crowd-reported incidents: receive, verify, vote on, display and republish.
 *
 * Every incident and vote is kept as received (the signed original) in
 * `records`; the traffic store gets the displayed view, with `expiresAt`
 * replaced by the lifetime the votes imply (incidentVotes.ts). Incident and
 * vote events are ephemeral on relays and sent once on the mesh, so with few
 * users a report would reach only whoever listened at that instant: while on
 * the road (topicManager's live gate) every held incident and its votes are
 * republished every REPUBLISH_INTERVAL_MS, so cars arriving later see it too.
 */

const STORAGE_KEY = 'traffic_incidents';
const TTL_SWEEP_INTERVAL_MS = 60 * 1000;
const REPUBLISH_INTERVAL_MS = 5 * 60 * 1000;
/** Most incidents republished per round (the most recent ones). */
const REPUBLISH_MAX_INCIDENTS = 10;
const MAX_DESCRIPTION_LENGTH = 200;
const MAX_FUTURE_SKEW_MS = 5 * 60 * 1000;
/** One report per reporter key per minute (by report time, so replays pass). */
const MIN_REPORT_INTERVAL_MS = 60 * 1000;
const MAX_TRACKED_REPORTERS = 1_000;
const MAX_RECORDS = 200;

interface IncidentRecord {
  incident: TrafficIncident;
  votes: Map<string, IncidentVote>;
}

let sweepInterval: ReturnType<typeof setInterval> | null = null;
let swarmUnsubscribe: (() => void) | null = null;
let nostrUnsubscribe: (() => void) | null = null;
const records = new Map<string, IncidentRecord>();
const reportTimesByPubkey = new Map<string, number[]>();
/** Incidents this device reported or voted on: never asked about again. */
const ownIncidentIds = new Set<string>();
const votedIncidentIds = new Set<string>();
let lastRepublishAt = 0;
let wasLive = false;

/** Stats for diagnostics. */
export const incidentExchangeStats = { republished: 0, votesCast: 0, votesReceived: 0 };

/**
 * Sign, accept locally, and broadcast an incident report. Falls back from
 * Hyperswarm to Nostr, and enqueues for replay when neither transport is up.
 */
export async function reportIncident(
  lat: number,
  lng: number,
  type: IncidentType,
  description: string,
): Promise<TrafficIncident> {
  const incident = await createSignedIncident(lat, lng, type, description);
  ownIncidentIds.add(incident.id);
  acceptIncident(incident);
  sendWire(encodeIncidentWire(incident), incident, { queue: true });
  return incident;
}

/** Whether to ask "still there?" about this incident (not ours, not answered). */
export function canVoteOn(incidentId: string): boolean {
  return (
    records.has(incidentId) && !ownIncidentIds.has(incidentId) && !votedIncidentIds.has(incidentId)
  );
}

/** Cast this device's "still there" / "gone" vote on an incident. */
export async function voteOnIncident(incidentId: string, kind: IncidentVoteKind): Promise<boolean> {
  const record = records.get(incidentId);
  if (!record || votedIncidentIds.has(incidentId)) return false;
  votedIncidentIds.add(incidentId);
  const { privateKey, publicKey } = getEphemeralKeypair('traffic');
  const unsigned = { incidentId, kind, voterPubkey: publicKey, castAt: Date.now() };
  const vote: IncidentVote = {
    ...unsigned,
    signature: await sign(voteSigningPayload(unsigned), privateKey),
  };
  addVote(record.votes, vote);
  incidentExchangeStats.votesCast += 1;
  refreshStore();
  persist();
  sendWire(encodeVoteWire(vote), record.incident);
  return true;
}

/**
 * Send an envelope on the mesh when it has peers, else to the relays. Only
 * reports may be queued for later; a vote or a republish that finds no
 * transport is simply dropped (the next republish covers it).
 */
function sendWire(wire: string, incident: TrafficIncident, opts: { queue?: boolean } = {}): void {
  const peerCount = useTrafficStore.getState().swarmPeerCount;
  if (isSwarmStarted() && peerCount >= MIN_PEER_THRESHOLD) {
    publishIncidentHyperswarm(wire);
  } else if (getConnectedRelayCount() > 0) {
    const expiresAt = incident.reportedAt + INCIDENT_LIFETIME.MAX_LIFETIME_MS;
    void publishIncidentNostr(wire, incident.geohash6.slice(0, 4), expiresAt).catch(() => {});
  } else if (opts.queue) {
    enqueue({ type: 'incident', payload: wire });
  }
}

/**
 * Decode, verify and accept an incident-channel envelope (an incident or a
 * vote) received from a transport. Returns true when it changed anything.
 */
export function receiveIncidentWire(raw: unknown): boolean {
  const vote = decodeVoteWire(raw);
  if (vote) return receiveVote(vote);
  const incident = decodeIncidentWire(raw);
  if (!incident) return false;
  if (!verifyIncident(incident)) return false;
  return acceptIncident(incident);
}

function receiveVote(vote: IncidentVote): boolean {
  const record = records.get(vote.incidentId);
  // A vote on an incident we never saw is dropped: republishing sends the
  // incident before its votes.
  if (!record) return false;
  if (!isVoteTimely(vote, record.incident, Date.now())) return false;
  if (!verifyVote(vote)) return false;
  if (addVote(record.votes, vote) === 'duplicate') return false;
  incidentExchangeStats.votesReceived += 1;
  refreshStore();
  persist();
  return true;
}

/** Hard end of an incident's life: the report time plus the maximum. */
function hardExpiry(incident: TrafficIncident): number {
  return Math.min(incident.expiresAt, incident.reportedAt + INCIDENT_LIFETIME.MAX_LIFETIME_MS);
}

function acceptIncident(incident: TrafficIncident): boolean {
  const now = Date.now();

  if (hardExpiry(incident) <= now) return false;
  if (!isReportableIncidentType(incident.type)) return false;
  if (incident.reportedAt > now + MAX_FUTURE_SKEW_MS) return false;
  if (incident.description.length > MAX_DESCRIPTION_LENGTH) return false;
  if (geohashEncode(incident.lat, incident.lng, 6) !== incident.geohash6) return false;
  if (records.has(incident.id)) return false;

  // Rate limit by report time, so a republished batch is not throttled by
  // arriving all at once, while one key still cannot flood reports.
  const times = reportTimesByPubkey.get(incident.reporterPubkey) ?? [];
  if (times.some((t) => Math.abs(t - incident.reportedAt) < MIN_REPORT_INTERVAL_MS)) {
    return false;
  }
  reportTimesByPubkey.set(incident.reporterPubkey, [...times, incident.reportedAt].slice(-10));
  if (reportTimesByPubkey.size > MAX_TRACKED_REPORTERS) {
    const oldest = reportTimesByPubkey.keys().next().value;
    if (oldest != null) reportTimesByPubkey.delete(oldest);
  }

  records.set(incident.id, { incident, votes: new Map() });
  if (records.size > MAX_RECORDS) {
    const oldest = [...records.values()].sort(
      (a, b) => a.incident.reportedAt - b.incident.reportedAt,
    )[0];
    records.delete(oldest.incident.id);
  }
  refreshStore();
  persist();
  return true;
}

/** Publish the displayed view: live incidents with their vote-derived expiry. */
function refreshStore(now: number = Date.now()): void {
  const visible: TrafficIncident[] = [];
  for (const { incident, votes } of records.values()) {
    const expiry = effectiveExpiry(incident, votes.values());
    if (expiry !== null && expiry > now) visible.push({ ...incident, expiresAt: expiry });
  }
  useTrafficStore.getState().setIncidents(visible);
}

/** Forget records past their hard expiry (votes cannot revive them). */
function sweep(now: number = Date.now()): void {
  let changed = false;
  for (const [id, record] of records) {
    if (hardExpiry(record.incident) <= now) {
      records.delete(id);
      ownIncidentIds.delete(id);
      votedIncidentIds.delete(id);
      changed = true;
    }
  }
  refreshStore(now);
  if (changed) persist();
}

/**
 * Republish every held incident and its votes, newest first. Cleared and
 * faded incidents go out too until their hard expiry: their votes are what
 * clears them on the receiving side.
 */
export function republishIncidents(now: number = Date.now()): number {
  const batch = [...records.values()]
    .filter((r) => hardExpiry(r.incident) > now)
    .sort((a, b) => b.incident.reportedAt - a.incident.reportedAt)
    .slice(0, REPUBLISH_MAX_INCIDENTS);
  for (const { incident, votes } of batch) {
    sendWire(encodeIncidentWire(incident), incident);
    for (const vote of votes.values()) sendWire(encodeVoteWire(vote), incident);
  }
  lastRepublishAt = now;
  incidentExchangeStats.republished += batch.length;
  return batch.length;
}

/** Periodic tick: sweep, and republish while live (at once when it turns on). */
function tick(): void {
  const now = Date.now();
  sweep(now);
  const live = isLiveTrafficActive();
  if (live && (!wasLive || now - lastRepublishAt >= REPUBLISH_INTERVAL_MS)) {
    republishIncidents(now);
  }
  wasLive = live;
}

function persist(): void {
  const incidents: string[] = [];
  const votes: string[] = [];
  for (const record of records.values()) {
    incidents.push(encodeIncidentWire(record.incident));
    for (const vote of record.votes.values()) votes.push(encodeVoteWire(vote));
  }
  storage.set(
    STORAGE_KEY,
    JSON.stringify({ incidents, votes, voted: [...votedIncidentIds], own: [...ownIncidentIds] }),
  );
}

/** Restore incidents and votes persisted from a previous session. */
export function loadPersistedIncidents(): void {
  const raw = storage.getString(STORAGE_KEY);
  if (!raw) return;
  try {
    const parsed: unknown = JSON.parse(raw);
    // Older builds stored a bare array of incident envelopes.
    const saved = Array.isArray(parsed)
      ? { incidents: parsed, votes: [], voted: [], own: [] }
      : (parsed as {
          incidents?: unknown[];
          votes?: unknown[];
          voted?: unknown[];
          own?: unknown[];
        });
    const now = Date.now();
    for (const entry of saved.incidents ?? []) {
      const incident = decodeIncidentWire(entry);
      if (!incident || hardExpiry(incident) <= now || records.has(incident.id)) continue;
      records.set(incident.id, { incident, votes: new Map() });
    }
    for (const entry of saved.votes ?? []) {
      const vote = decodeVoteWire(entry);
      const record = vote ? records.get(vote.incidentId) : undefined;
      if (vote && record) addVote(record.votes, vote);
    }
    for (const id of saved.voted ?? []) if (typeof id === 'string') votedIncidentIds.add(id);
    for (const id of saved.own ?? []) if (typeof id === 'string') ownIncidentIds.add(id);
    refreshStore(now);
  } catch {
    // Ignore corrupt persistence.
  }
}

/** Subscribe to both transports, restore persistence, and start the tick. */
export function initIncidentExchange(): void {
  loadPersistedIncidents();
  if (!swarmUnsubscribe) swarmUnsubscribe = onSwarmIncident(receiveIncidentWire);
  if (!nostrUnsubscribe) {
    nostrUnsubscribe = onNostrIncident((incident) => receiveIncidentWire(incident));
  }
  if (!sweepInterval) {
    sweepInterval = setInterval(tick, TTL_SWEEP_INTERVAL_MS);
  }
}

export function disposeIncidentExchange(): void {
  swarmUnsubscribe?.();
  nostrUnsubscribe?.();
  swarmUnsubscribe = null;
  nostrUnsubscribe = null;
  if (sweepInterval) {
    clearInterval(sweepInterval);
    sweepInterval = null;
  }
}

/** Clear in-memory state (tests). */
export function resetIncidentExchangeState(): void {
  records.clear();
  reportTimesByPubkey.clear();
  ownIncidentIds.clear();
  votedIncidentIds.clear();
  lastRepublishAt = 0;
  wasLive = false;
  incidentExchangeStats.republished = 0;
  incidentExchangeStats.votesCast = 0;
  incidentExchangeStats.votesReceived = 0;
}
