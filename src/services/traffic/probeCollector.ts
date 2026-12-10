import * as Location from 'expo-location';
import { randomBytes } from '@noble/hashes/utils';
import { encode as geohashEncode } from '../../utils/geohash';
import { publishProbe as hyperswarmPublish, isStarted as isSwarmStarted } from './hyperswarmBridge';
import { publishProbe as nostrPublish } from './nostrFallback';
import { useSettingsStore } from '../../stores/settingsStore';
import { useTrafficStore } from '../../stores/trafficStore';
import { useNavigationStore } from '../../stores/navigationStore';
import type { TrafficProbe } from '../../models/traffic';
import { consumePublishBudget } from './publishBudget';
import { ProbeIdRotation, TripEndpointBuffer, coarsenTimestamp } from './probePrivacy';
import { rotateEphemeralKeys } from '../identity/ephemeralIdentity';
import { logDiagnostic } from '../diagnostics/diagnosticsLog';
import { PROBE_PROTOCOL_VERSION } from './probeAggregation';
import { onDrivingPosition } from './topicManager';

const PUBLISH_INTERVAL_MS = 5_000;
/**
 * Public Nostr relays are shared infrastructure. When the swarm has too few
 * peers and probes fall back to relays, sample at 1/6 the local GPS rate so a
 * launch spike does not turn into thousands of events per second per relay.
 */
const NOSTR_PUBLISH_MIN_INTERVAL_MS = 30_000;
const MIN_SPEED_MPH = 3;

let intervalId: ReturnType<typeof setInterval> | null = null;
let lastNostrPublishAt = 0;
/**
 * A probe id links probes together: renewed at each trip start, and every
 * 2.5 km or 10 min at the next segment boundary (see ProbeIdRotation).
 */
let currentProbeId: Uint8Array = randomBytes(32);
const rotation = new ProbeIdRotation(Date.now());

function renewIdentity(): void {
  currentProbeId = randomBytes(32);
  rotateEphemeralKeys('traffic');
}

function newTripIdentity(): void {
  renewIdentity();
  rotation.reset(Date.now());
}

/** Trip start and end stay private: see probePrivacy.ts. */
const endpointBuffer = new TripEndpointBuffer<TrafficProbe>(
  undefined,
  undefined,
  newTripIdentity,
  (droppedAtEnd) => {
    logDiagnostic('traffic', 'info', 'probe trip ended', {
      tripDroppedAtEnd: droppedAtEnd,
      ...endpointBuffer.stats,
    });
  },
);

/** Diagnostics/tests: what the endpoint buffer published and withheld. */
export function getProbePrivacyStats() {
  return { ...endpointBuffer.stats, held: endpointBuffer.heldCount };
}

/**
 * After a renewal the first segment under the new id stays silent: an
 * observer collecting every probe could otherwise link the old id to the new
 * one by continuity (adjacent segment, same speed, seconds apart). Where
 * other cars drive, the gap blurs that link; on an empty road nothing will.
 */
let silentSegment: string | null = null;

/** The probe id for this fix, or null while the post-renewal silence lasts. */
function getProbeId(segmentId: string, lat: number, lng: number): Uint8Array | null {
  if (rotation.update(segmentId, lat, lng, Date.now())) {
    renewIdentity();
    silentSegment = segmentId;
  }
  if (silentSegment !== null) {
    if (segmentId === silentSegment) return null;
    silentSegment = null;
  }
  return currentProbeId;
}

/** Destination and stops of the guided trip, so the buffer can hide them. */
function guidedTripEndpoints(): Array<{ lat: number; lng: number }> {
  const nav = useNavigationStore.getState();
  if (!nav.isNavigating || !nav.destination) return [];
  return [nav.destination, ...nav.waypoints].map(({ lat, lng }) => ({ lat, lng }));
}

function encodeTrafficProbe(probe: TrafficProbe): string {
  // Compact JSON for Hyperswarm exchange (migrate to protobuf in production)
  return JSON.stringify({
    g6: probe.geohash6,
    sid: probe.segmentId,
    spd: probe.speedMph,
    brg: probe.bearing,
    ts: probe.timestamp,
    pid: Array.from(probe.probeId),
    v: PROBE_PROTOCOL_VERSION,
  });
}

/**
 * Minimum swarm peers before probes stay on the mesh.
 *
 * At scale the relay path must stay rare: probes are high-frequency (every few
 * seconds), so they only leave the mesh when the swarm has **no** peers at
 * all. A device with even one peer publishes over Hyperswarm (which reaches
 * that peer) instead of broadcasting to donation-funded public relays. The
 * daily publish budget (publishBudget.ts) is the hard backstop.
 */
export const PROBE_RELAY_MIN_PEERS = 1;

/**
 * Choose the transport for an outbound probe: Hyperswarm while any peer is
 * connected, otherwise the Nostr relay fallback.
 */
export function selectProbeTransport(
  swarmStarted: boolean,
  swarmPeerCount: number,
): 'hyperswarm' | 'nostr' {
  return swarmStarted && swarmPeerCount >= PROBE_RELAY_MIN_PEERS ? 'hyperswarm' : 'nostr';
}

async function publish(probe: TrafficProbe): Promise<void> {
  const swarmPeerCount = useTrafficStore.getState().swarmPeerCount;

  // Primary: Hyperswarm direct P2P exchange
  if (selectProbeTransport(isSwarmStarted(), swarmPeerCount) === 'hyperswarm') {
    hyperswarmPublish(encodeTrafficProbe(probe));
    return;
  }
  // Fallback: Nostr relay broadcast, sampled and budgeted to protect
  // donation-funded public relays.
  const now = Date.now();
  if (now - lastNostrPublishAt < NOSTR_PUBLISH_MIN_INTERVAL_MS) return;
  if (!consumePublishBudget('probe', now)) return;
  lastNostrPublishAt = now;
  await nostrPublish(probe, probe.geohash6.slice(0, 4));
}

async function collectAndPublish(): Promise<void> {
  const perms = useSettingsStore.getState().permissions;
  if (!perms.trafficTelemetryEnabled) return;

  try {
    const location = await Location.getCurrentPositionAsync({
      accuracy: Location.Accuracy.High,
    });

    const speedMps = location.coords.speed ?? 0;
    const speedMph = Math.max(0, speedMps * 2.23694);
    if (speedMph < MIN_SPEED_MPH) return;

    const bearing = Math.round(location.coords.heading ?? 0) % 360;
    const geohash6 = geohashEncode(location.coords.latitude, location.coords.longitude, 6);

    onDrivingPosition(location.coords.latitude, location.coords.longitude);
    const probeId = getProbeId(geohash6, location.coords.latitude, location.coords.longitude);
    if (!probeId) return;

    const probe: TrafficProbe = {
      geohash6,
      segmentId: geohash6, // use geohash6 as segment ID until nearest-segment lookup (T042)
      speedMph: Math.round(speedMph * 10) / 10,
      bearing,
      timestamp: coarsenTimestamp(Math.floor(Date.now() / 1000)),
      probeId,
    };

    endpointBuffer.setEndpoints(guidedTripEndpoints());
    const ready = endpointBuffer.push(probe, location.coords.latitude, location.coords.longitude);
    for (const released of ready) await publish(released);
  } catch {
    // location unavailable or publish failed — silently skip
  }
}

export function startProbeCollector(): void {
  if (intervalId) return;
  intervalId = setInterval(collectAndPublish, PUBLISH_INTERVAL_MS);
}

export function stopProbeCollector(): void {
  // Whatever is still held is the approach to where the user stopped.
  endpointBuffer.reset();
  if (intervalId) {
    clearInterval(intervalId);
    intervalId = null;
  }
}

export function isCollecting(): boolean {
  return intervalId !== null;
}
