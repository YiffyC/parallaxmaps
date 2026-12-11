import { createSigningPayload, verify } from '../identity/signing';
import { haversineMeters } from '../../utils/routeSnap';
import type { TrafficIncident } from '../../models/traffic';

/**
 * "Still there" / "gone" votes on crowd-reported incidents, and the lifetime
 * they imply. Pure: no transport, no store (see incidentExchangeService).
 *
 * - An incident nobody confirms fades UNCONFIRMED_MS after the report or the
 *   last "still there", never past MAX_LIFETIME_MS after the report. The
 *   reporter's `expiresAt` is not covered by the signature, so it is only ever
 *   a lower bound, never an extension.
 * - GONE_TO_CLEAR distinct "gone" votes since the last "still there" clear it.
 *   (Reports are signed with a rotating throwaway key, so the reporter cannot
 *   be told apart from anyone else afterwards: their vote counts like others.)
 * - The latest evidence wins: a "still there" resets the "gone" count.
 */
export const INCIDENT_LIFETIME = Object.freeze({
  MAX_LIFETIME_MS: 2 * 60 * 60 * 1000,
  UNCONFIRMED_MS: 45 * 60 * 1000,
  GONE_TO_CLEAR: 2,
  /** Clock skew tolerated on a vote's timestamp. */
  MAX_SKEW_MS: 5 * 60 * 1000,
  /** Votes kept per incident (one per voter, the latest). */
  MAX_VOTES: 16,
});

export type IncidentVoteKind = 'still' | 'gone';

export interface IncidentVote {
  incidentId: string;
  kind: IncidentVoteKind;
  voterPubkey: string;
  /** ms */
  castAt: number;
  /** Schnorr signature (hex) over voteSigningPayload. */
  signature: string;
}

/** Wire envelope, sent on the same channels as incidents (`t: 'i'`). */
export interface IncidentVoteWire {
  t: 'iv';
  i: string;
  k: 's' | 'g';
  pk: string;
  at: number;
  s: string;
}

export function voteSigningPayload(vote: Omit<IncidentVote, 'signature'>): string {
  return createSigningPayload(
    'incident-vote',
    vote.incidentId,
    vote.kind,
    vote.voterPubkey,
    String(vote.castAt),
  );
}

export function encodeVoteWire(vote: IncidentVote): string {
  const wire: IncidentVoteWire = {
    t: 'iv',
    i: vote.incidentId,
    k: vote.kind === 'still' ? 's' : 'g',
    pk: vote.voterPubkey,
    at: vote.castAt,
    s: vote.signature,
  };
  return JSON.stringify(wire);
}

/** Parse a vote envelope (string or object); null when it is not one. */
export function decodeVoteWire(raw: unknown): IncidentVote | null {
  let parsed: unknown = raw;
  if (typeof raw === 'string') {
    try {
      parsed = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (!parsed || typeof parsed !== 'object') return null;
  const msg = parsed as Partial<IncidentVoteWire>;
  if (msg.t !== 'iv') return null;
  if (typeof msg.i !== 'string' || typeof msg.pk !== 'string' || typeof msg.s !== 'string') {
    return null;
  }
  if (typeof msg.at !== 'number' || !Number.isFinite(msg.at)) return null;
  if (msg.k !== 's' && msg.k !== 'g') return null;
  return {
    incidentId: msg.i,
    kind: msg.k === 's' ? 'still' : 'gone',
    voterPubkey: msg.pk,
    castAt: msg.at,
    signature: msg.s,
  };
}

export function verifyVote(vote: IncidentVote): boolean {
  try {
    return verify(voteSigningPayload(vote), vote.signature, vote.voterPubkey);
  } catch {
    return false;
  }
}

/** Whether a (verified) vote may count for this incident at `now`. */
export function isVoteTimely(vote: IncidentVote, incident: TrafficIncident, now: number): boolean {
  const { MAX_SKEW_MS, MAX_LIFETIME_MS } = INCIDENT_LIFETIME;
  return (
    vote.castAt >= incident.reportedAt - MAX_SKEW_MS &&
    vote.castAt <= now + MAX_SKEW_MS &&
    vote.castAt <= incident.reportedAt + MAX_LIFETIME_MS
  );
}

/**
 * When the incident stops being shown, or null when the votes cleared it.
 * `votes` holds at most one vote per voter.
 */
export function effectiveExpiry(
  incident: TrafficIncident,
  votes: Iterable<IncidentVote>,
): number | null {
  const { MAX_LIFETIME_MS, UNCONFIRMED_MS, GONE_TO_CLEAR } = INCIDENT_LIFETIME;
  const sorted = [...votes].sort((a, b) => a.castAt - b.castAt);
  let lastStill = incident.reportedAt;
  let gone = new Set<string>();
  for (const vote of sorted) {
    if (vote.kind === 'still') {
      lastStill = Math.max(lastStill, vote.castAt);
      gone = new Set();
    } else {
      gone.add(vote.voterPubkey);
    }
  }
  if (gone.size >= GONE_TO_CLEAR) return null;
  const cap = Math.min(incident.reportedAt + MAX_LIFETIME_MS, incident.expiresAt);
  return Math.min(cap, lastStill + UNCONFIRMED_MS);
}

/** Keep one vote per voter (the latest), at most MAX_VOTES (the latest). */
export function addVote(
  votes: Map<string, IncidentVote>,
  vote: IncidentVote,
): 'added' | 'duplicate' {
  const previous = votes.get(vote.voterPubkey);
  if (previous && previous.castAt >= vote.castAt) return 'duplicate';
  votes.set(vote.voterPubkey, vote);
  if (votes.size > INCIDENT_LIFETIME.MAX_VOTES) {
    const oldest = [...votes.values()].sort((a, b) => a.castAt - b.castAt)[0];
    votes.delete(oldest.voterPubkey);
  }
  return 'added';
}

/** How close the car must get for an incident to count as driven past. */
export const PASS_NEAR_METERS = 150;
/** How far it must then move away (after its closest point) to ask. */
export const PASS_AWAY_METERS = 100;

/**
 * Detects incidents the car has just driven past, to ask "still there?".
 * An incident counts once the car came within PASS_NEAR_METERS of it and has
 * since moved PASS_AWAY_METERS further away than its closest approach. No route
 * needed, so it works whatever the car follows.
 */
export class PassedIncidentTracker {
  private closest = new Map<string, number>();
  private asked = new Set<string>();

  /** `position` is [lng, lat]. Returns incidents just passed (each once). */
  update(position: [number, number], incidents: ReadonlyArray<TrafficIncident>): TrafficIncident[] {
    const passed: TrafficIncident[] = [];
    const live = new Set<string>();
    for (const incident of incidents) {
      live.add(incident.id);
      if (this.asked.has(incident.id)) continue;
      const d = haversineMeters(position, [incident.lng, incident.lat]);
      if (!Number.isFinite(d)) continue;
      const best = this.closest.get(incident.id);
      if (best === undefined) {
        if (d <= PASS_NEAR_METERS) this.closest.set(incident.id, d);
        continue;
      }
      if (d < best) {
        this.closest.set(incident.id, d);
      } else if (d >= best + PASS_AWAY_METERS) {
        this.closest.delete(incident.id);
        this.asked.add(incident.id);
        passed.push(incident);
      }
    }
    for (const id of this.closest.keys()) if (!live.has(id)) this.closest.delete(id);
    return passed;
  }

  reset(): void {
    this.closest.clear();
    this.asked.clear();
  }
}
