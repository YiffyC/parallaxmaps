/**
 * Nostr relay fallback for traffic probe exchange.
 *
 * Used when the Hyperswarm mesh has < MIN_PEER_THRESHOLD peers for a
 * geohash area. Publishes/subscribes traffic probes as ephemeral Nostr
 * events (kind 20100) over plain WebSockets — runs entirely in Hermes,
 * no extra runtime required.
 *
 * Nostr event structure:
 *   kind: 20100 (ephemeral — relays SHOULD NOT store long-term)
 *   tags: [["g", "<geohash4>"], ["expiration", "<unix_ts + 300>"]]
 *   content: JSON-encoded TrafficProbe
 */

import { PROBE_PROTOCOL_VERSION } from './probeAggregation';
import { schnorr } from '@noble/curves/secp256k1';
import { sha256 } from '@noble/hashes/sha256';
import {
  getEphemeralKeypair,
  isOwnEphemeralKey,
  type EphemeralScope,
} from '../identity/ephemeralIdentity';
import type { TrafficIncident, TrafficProbe } from '../../models/traffic';
import { encodeIncidentWire } from './incidentWire';

// ── Constants ───────────────────────────────────────────────────────

/** Custom ephemeral event kind for traffic probes (20000-29999 = ephemeral). */
const TRAFFIC_PROBE_KIND = 20100;

/** Ephemeral event kind for signed incident reports. */
const INCIDENT_KIND = 20101;

/**
 * NIP-13 proof of work required on probe events, in leading zero bits of the
 * event id. A relay is open to anyone with free keys and has no notion of a
 * device, so the only lever on relay spam is cost: 2^16 hashes per probe is
 * about a second on a phone (once per 30 s at most, see probeCollector) and
 * still adds up for a spammer. It does not replace attested tokens.
 */
export const PROBE_POW_BITS = 16;
/**
 * Proof of work on incident and vote events (kind 20101). Lower than probes:
 * they are rarer, and republishing sends several at once. Two forged "gone"
 * votes clear an incident, so they must not be free either.
 */
export const INCIDENT_POW_BITS = 12;
/** Hashes between yields to the JS thread while mining (keeps the UI smooth). */
const POW_YIELD_EVERY = 2_000;

/** Probe TTL in seconds — relays should discard after this. */
const PROBE_EXPIRATION_S = 300; // 5 minutes

/** Maximum relays to connect simultaneously. */
const MAX_RELAYS = 3;

/** Reconnect delay after a relay disconnects. */
const RECONNECT_DELAY_MS = 5_000;

/** WebSocket close code for intentional disconnect. */
const WS_CLOSE_NORMAL = 1000;

// ── Default relay list ──────────────────────────────────────────────

const DEFAULT_RELAYS = ['wss://relay.damus.io', 'wss://nos.lol', 'wss://relay.nostr.band'];

// ── Types ───────────────────────────────────────────────────────────

export interface NostrEvent {
  id: string;
  pubkey: string;
  created_at: number;
  kind: number;
  tags: string[][];
  content: string;
  sig: string;
}

type ProbeCallback = (probe: TrafficProbe, eventPubkey: string) => void;
type IncidentCallback = (incident: unknown, eventPubkey: string) => void;

// ── State ───────────────────────────────────────────────────────────

const sockets = new Map<string, WebSocket>();
const reconnectTimers = new Map<string, ReturnType<typeof setTimeout>>();
let subscribedGeohashes = new Set<string>();
let probeCallbacks: ProbeCallback[] = [];
let incidentCallbacks: IncidentCallback[] = [];
let disposed = false;

// ── Lifecycle ───────────────────────────────────────────────────────

/**
 * Initialize Nostr fallback — connects to default relays. Safe to call
 * multiple times. Events are signed with throwaway keys
 * (`ephemeralIdentity.ts`), never the user's permanent identity: relays must
 * not be able to link one person's trips together.
 */
export async function initNostrFallback(relayUrls?: string[]): Promise<void> {
  disposed = false;

  const relays = relayUrls ?? DEFAULT_RELAYS;
  for (const url of relays.slice(0, MAX_RELAYS)) {
    connectRelay(url);
  }
}

/** Disconnect all relay WebSockets and clear state. */
export function disposeNostrFallback(): void {
  disposed = true;
  for (const [url, ws] of sockets) {
    ws.close(WS_CLOSE_NORMAL);
    sockets.delete(url);
  }
  for (const timer of reconnectTimers.values()) {
    clearTimeout(timer);
  }
  reconnectTimers.clear();
  subscribedGeohashes.clear();
  probeCallbacks = [];
  incidentCallbacks = [];
}

// ── Relay connection management ─────────────────────────────────────

function connectRelay(url: string): void {
  if (disposed || sockets.has(url)) return;

  const ws = new WebSocket(url);
  sockets.set(url, ws);

  ws.onopen = () => {
    // Re-subscribe to active geohashes on this relay
    for (const gh of subscribedGeohashes) {
      sendSubscription(ws, gh);
    }
  };

  ws.onmessage = (event) => {
    handleRelayMessage(event.data as string);
  };

  ws.onclose = () => {
    sockets.delete(url);
    if (!disposed) {
      const timer = setTimeout(() => {
        reconnectTimers.delete(url);
        connectRelay(url);
      }, RECONNECT_DELAY_MS);
      reconnectTimers.set(url, timer);
    }
  };

  ws.onerror = () => {
    // onclose will fire after onerror
  };
}

// ── Subscriptions ───────────────────────────────────────────────────

/**
 * Subscribe to traffic probes for a geohash4 cell across all connected relays.
 */
export function subscribeGeohash(geohash4: string): void {
  subscribedGeohashes.add(geohash4);
  for (const ws of sockets.values()) {
    if (ws.readyState === WebSocket.OPEN) {
      sendSubscription(ws, geohash4);
    }
  }
}

/**
 * Unsubscribe from a geohash4 cell.
 */
export function unsubscribeGeohash(geohash4: string): void {
  subscribedGeohashes.delete(geohash4);
  const subId = subscriptionId(geohash4);
  for (const ws of sockets.values()) {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(['CLOSE', subId]));
    }
  }
}

/** Update the full set of geohash4 subscriptions, adding/removing as needed. */
export function syncSubscriptions(geohashes: Set<string>): void {
  const toAdd = [...geohashes].filter((g) => !subscribedGeohashes.has(g));
  const toRemove = [...subscribedGeohashes].filter((g) => !geohashes.has(g));
  for (const g of toRemove) unsubscribeGeohash(g);
  for (const g of toAdd) subscribeGeohash(g);
}

function subscriptionId(geohash4: string): string {
  return `traffic-${geohash4}`;
}

function sendSubscription(ws: WebSocket, geohash4: string): void {
  // NIP-01 REQ: filter by kind + geohash "g" tag
  const filter = {
    kinds: [TRAFFIC_PROBE_KIND, INCIDENT_KIND],
    '#g': [geohash4],
    limit: 50,
  };
  ws.send(JSON.stringify(['REQ', subscriptionId(geohash4), filter]));
}

// ── Publishing ──────────────────────────────────────────────────────

/**
 * Publish a traffic probe as an ephemeral Nostr event to all connected relays.
 */
export async function publishProbe(probe: TrafficProbe, geohash4: string): Promise<void> {
  const now = Math.floor(Date.now() / 1000);
  const expiration = String(now + PROBE_EXPIRATION_S);

  const content = JSON.stringify({
    g6: probe.geohash6,
    sid: probe.segmentId,
    spd: probe.speedMph,
    brg: probe.bearing,
    ts: probe.timestamp,
    v: PROBE_PROTOCOL_VERSION,
  });

  const tags: string[][] = [
    ['g', geohash4],
    ['expiration', expiration],
  ];

  const event = await createMinedEvent(TRAFFIC_PROBE_KIND, content, tags, now, PROBE_POW_BITS);

  const msg = JSON.stringify(['EVENT', event]);
  for (const ws of sockets.values()) {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(msg);
    }
  }
}

/**
 * Publish a signed incident as an ephemeral Nostr event to all connected relays.
 * The incident's own Schnorr signature is carried in the content so receivers
 * can verify it independently of the NIP-01 event signature.
 */
export async function publishIncident(incident: TrafficIncident, geohash4: string): Promise<void> {
  await publishIncidentWire(encodeIncidentWire(incident), geohash4, incident.expiresAt);
}

/**
 * Publish an incident-channel envelope (an incident or a vote on one) to the
 * relays, for the geohash4 cell, expiring at `expiresAtMs`.
 */
export async function publishIncidentWire(
  content: string,
  geohash4: string,
  expiresAtMs: number,
): Promise<void> {
  const now = Math.floor(Date.now() / 1000);
  const tags: string[][] = [
    ['g', geohash4],
    ['expiration', String(Math.floor(expiresAtMs / 1000))],
  ];

  const event = await createMinedEvent(INCIDENT_KIND, content, tags, now, INCIDENT_POW_BITS);

  const msg = JSON.stringify(['EVENT', event]);
  for (const ws of sockets.values()) {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(msg);
    }
  }
}

// ── Incoming events ─────────────────────────────────────────────────

function handleRelayMessage(raw: string): void {
  try {
    const msg = JSON.parse(raw) as unknown[];
    if (!Array.isArray(msg)) return;

    // NIP-01: ["EVENT", <subscription_id>, <event>]
    if (msg[0] === 'EVENT' && msg.length >= 3) {
      const event = msg[2] as NostrEvent;
      processIncomingEvent(event);
    }
    // EOSE, OK, NOTICE — ignored for traffic
  } catch {
    // Malformed relay message
  }
}

function processIncomingEvent(event: NostrEvent): void {
  // Ignore own events
  if (isOwnEphemeralKey(event.pubkey)) return;

  // Only probe and incident kinds are handled here
  if (event.kind !== TRAFFIC_PROBE_KIND && event.kind !== INCIDENT_KIND) return;

  // Verify NIP-01 event ID and Schnorr signature
  if (!verifyEvent(event)) return;
  // Probes must carry the proof of work (NIP-13): cheap keys, costly events.
  if (event.kind === TRAFFIC_PROBE_KIND && !hasProofOfWork(event, PROBE_POW_BITS)) return;
  if (event.kind === INCIDENT_KIND && !hasProofOfWork(event, INCIDENT_POW_BITS)) return;

  // Check expiration
  const expirationTag = event.tags.find((t) => t[0] === 'expiration');
  if (expirationTag) {
    const expiry = parseInt(expirationTag[1], 10);
    if (expiry > 0 && expiry < Math.floor(Date.now() / 1000)) return; // Expired
  }

  if (event.kind === INCIDENT_KIND) {
    try {
      const data = JSON.parse(event.content);
      for (const cb of incidentCallbacks) {
        cb(data, event.pubkey);
      }
    } catch {
      // Invalid incident content
    }
    return;
  }

  // Parse probe content
  try {
    const data = JSON.parse(event.content);
    const probe: TrafficProbe = {
      geohash6: data.g6 ?? '',
      segmentId: data.sid ?? '',
      speedMph: data.spd ?? 0,
      bearing: data.brg ?? 0,
      timestamp: data.ts ?? event.created_at,
      probeId: new Uint8Array(0), // No probe ID in Nostr events
    };

    for (const cb of probeCallbacks) {
      cb(probe, event.pubkey);
    }
  } catch {
    // Invalid probe content
  }
}

// ── Proof of work (NIP-13) ──────────────────────────────────────────

/** Leading zero bits of a hex id. */
export function leadingZeroBits(hexId: string): number {
  let bits = 0;
  for (const char of hexId) {
    const nibble = parseInt(char, 16);
    if (Number.isNaN(nibble)) return bits;
    if (nibble === 0) {
      bits += 4;
      continue;
    }
    return bits + Math.clz32(nibble) - 28;
  }
  return bits;
}

/**
 * True when the event id has at least `minBits` zero bits AND its nonce tag
 * commits to at least that target: a lucky id mined for a lower target does
 * not count (NIP-13). Call after verifyEvent, which checks the id.
 */
export function hasProofOfWork(event: NostrEvent, minBits: number): boolean {
  const nonce = event.tags.find((t) => t[0] === 'nonce');
  const target = nonce ? parseInt(nonce[2] ?? '', 10) : NaN;
  if (!Number.isFinite(target) || target < minBits) return false;
  return leadingZeroBits(event.id) >= minBits;
}

/**
 * Sign an event after mining a nonce for `bits` of proof of work (NIP-13).
 * The key is taken once, before mining, so a rotation during the loop cannot
 * split the id from the signature.
 */
export async function createMinedEvent(
  kind: number,
  content: string,
  tags: string[][],
  createdAt: number,
  bits: number,
  scope: EphemeralScope = 'traffic',
): Promise<NostrEvent> {
  const { privateKey, publicKey } = getEphemeralKeypair(scope);
  const encoder = new TextEncoder();
  for (let nonce = 0; ; nonce++) {
    const minedTags = [...tags, ['nonce', String(nonce), String(bits)]];
    const serialized = JSON.stringify([0, publicKey, createdAt, kind, minedTags, content]);
    const idBytes = sha256(encoder.encode(serialized));
    const id = bytesToHex(idBytes);
    if (leadingZeroBits(id) >= bits) {
      return {
        id,
        pubkey: publicKey,
        created_at: createdAt,
        kind,
        tags: minedTags,
        content,
        sig: bytesToHex(schnorr.sign(idBytes, privateKey)),
      };
    }
    if (nonce % POW_YIELD_EVERY === POW_YIELD_EVERY - 1) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  }
}

// ── Event signing (NIP-01) ──────────────────────────────────────────

/**
 * Sign an arbitrary NIP-01 event with the scope's current throwaway key
 * (`traffic` by default; the profile exchange uses `profile`).
 */
export async function createSignedEvent(
  kind: number,
  content: string,
  tags: string[][],
  createdAt: number,
  scope: EphemeralScope = 'traffic',
): Promise<NostrEvent> {
  const { privateKey, publicKey } = getEphemeralKeypair(scope);
  const serialized = JSON.stringify([0, publicKey, createdAt, kind, tags, content]);
  const idBytes = sha256(new TextEncoder().encode(serialized));
  const id = bytesToHex(idBytes);

  const sig = bytesToHex(schnorr.sign(idBytes, privateKey));

  return {
    id,
    pubkey: publicKey,
    created_at: createdAt,
    kind,
    tags,
    content,
    sig,
  };
}

// ── Event handlers ──────────────────────────────────────────────────

export function onProbe(handler: ProbeCallback): () => void {
  probeCallbacks.push(handler);
  return () => {
    probeCallbacks = probeCallbacks.filter((h) => h !== handler);
  };
}

/** A peer broadcast an incident envelope (compact, unverified). */
export function onIncident(handler: IncidentCallback): () => void {
  incidentCallbacks.push(handler);
  return () => {
    incidentCallbacks = incidentCallbacks.filter((h) => h !== handler);
  };
}

// ── Utilities ───────────────────────────────────────────────────────

export function getConnectedRelayCount(): number {
  let count = 0;
  for (const ws of sockets.values()) {
    if (ws.readyState === WebSocket.OPEN) count++;
  }
  return count;
}

/** Send a pre-signed stored event (e.g. a traffic profile) to every open relay. */
export function publishStoredEvent(event: NostrEvent): number {
  const msg = JSON.stringify(['EVENT', event]);
  let sent = 0;
  for (const ws of sockets.values()) {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(msg);
      sent++;
    }
  }
  return sent;
}

export function getSubscribedGeohashes(): string[] {
  return Array.from(subscribedGeohashes);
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

/**
 * Verify NIP-01 event: check that id == sha256([0,pubkey,...]) and that
 * the Schnorr signature over id is valid for event.pubkey.
 * Exported so sibling traffic transports verify with the same rules.
 */
export function verifyEvent(event: NostrEvent): boolean {
  try {
    const serialized = JSON.stringify([
      0,
      event.pubkey,
      event.created_at,
      event.kind,
      event.tags,
      event.content,
    ]);
    const expectedId = bytesToHex(sha256(new TextEncoder().encode(serialized)));
    if (expectedId !== event.id) return false;
    return schnorr.verify(hexToBytes(event.sig), hexToBytes(event.id), event.pubkey);
  } catch {
    return false;
  }
}
