import NetInfo, { type NetInfoState } from '@react-native-community/netinfo';
import { encode as geohashEncode, neighbors as geohashNeighbors } from '../../utils/geohash';
import {
  joinTopic,
  leaveTopic,
  isStarted as isSwarmStarted,
  setNetworkProfile,
} from './hyperswarmBridge';
import { syncSubscriptions as nostrSync } from './nostrFallback';
import { useTrafficStore } from '../../stores/trafficStore';
import { MIN_PEER_THRESHOLD } from '../../models/traffic';
import { isMeteredConnection, selectTrafficCells } from './densityPolicy';
import { useNavigationStore } from '../../stores/navigationStore';
import { useCarPlayStore } from '../../stores/carPlayStore';
import { TRIP_BUFFER_METERS } from './probePrivacy';

/**
 * Live traffic topics: Hyperswarm geohash4 cells, and the Nostr relay
 * subscriptions that stand in when the swarm is sparse.
 *
 * Both are **live only on the road**: during a trip or with CarPlay connected,
 * on a cellular link, and once the car is TRIP_BUFFER_METERS from where the
 * drive started. Joining a topic publishes this device's IP to anyone who looks
 * the cell up (the cells are public and few enough to watch them all), and a
 * relay subscription tells the relay which area matters to you. At home that
 * ties a fixed Wi-Fi IP to the cell around it; a phone often still is on the
 * home Wi-Fi as a drive starts. On cellular, carrier NAT shares the IPv4 with
 * other subscribers, and HyperDHT 6 only uses IPv4 (it binds 0.0.0.0 and
 * resolves family 4), so a per-subscriber IPv6 address is not exposed.
 *
 * Off the road nothing live is joined: probe and incident events are
 * ephemeral (kind 20100/20101, relays do not keep them), so a subscription at
 * rest would only show what happens after it opens, at the price of the area.
 */

const DEBOUNCE_MS = 500;

const activeSwarmTopics = new Set<string>();
const activeNostrTopics = new Set<string>();
let debounceTimer: ReturnType<typeof setTimeout> | null = null;
let networkUnsubscribe: (() => void) | null = null;
let storeUnsubscribes: Array<() => void> = [];
let metered = false;
let cellular = false;
let driving = false;
/** Where this drive started, and whether the car has left its surroundings. */
let tripOrigin: { lat: number; lng: number } | null = null;
let pastTripStart = false;
let live = false;
/** Last cells (viewport, or the car while driving). */
let lastCells: string[] = [];

/** True while a trip is running or CarPlay is connected. */
export function isDrivingForMesh(): boolean {
  return useNavigationStore.getState().isNavigating || useCarPlayStore.getState().connected;
}

/** True when live topics may be joined (see the module comment). */
export function isLiveTrafficActive(): boolean {
  return live;
}

function metersBetween(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const kx = 111_320 * Math.cos((((a.lat + b.lat) / 2) * Math.PI) / 180);
  return Math.hypot((b.lng - a.lng) * kx, (b.lat - a.lat) * 111_320);
}

/**
 * Re-evaluate the gate. The device announces itself (Hyperswarm server role)
 * only while live: someone has to announce or nobody can connect, and a moving
 * phone on cellular is the least identifying place to do it. The worklet reads
 * the profile's "metered" flag as "do not announce, drop inbound peers".
 */
function refreshLive(): void {
  const next = driving && cellular && pastTripStart;
  if (next === live) return;
  live = next;
  setNetworkProfile(!live);
  syncTopics(lastCells);
}

function refreshDriving(): void {
  const next = isDrivingForMesh();
  if (next === driving) return;
  driving = next;
  tripOrigin = null;
  pastTripStart = false;
  refreshLive();
}

/** Track the car against the drive's start (TRIP_BUFFER_METERS). */
function notePosition(lat: number, lng: number): void {
  if (!driving) return;
  if (!tripOrigin) {
    tripOrigin = { lat, lng };
    return;
  }
  if (!pastTripStart && metersBetween(tripOrigin, { lat, lng }) >= TRIP_BUFFER_METERS) {
    pastTripStart = true;
    refreshLive();
  }
}

function getVisibleGeohash4Cells(centerLat: number, centerLng: number): string[] {
  // geohash4 precision (~39 km × 20 km cells) for traffic topic discovery
  const center = geohashEncode(centerLat, centerLng, 4);
  return [center, ...geohashNeighbors(center)];
}

/** Join/leave swarm topics and relay subscriptions to match the gate. */
function syncTopics(desiredCells: string[]): void {
  const desiredSet = live ? new Set(selectTrafficCells(desiredCells, metered)) : new Set<string>();
  const swarmPeerCount = useTrafficStore.getState().swarmPeerCount;

  if (isSwarmStarted()) {
    const toJoin = [...desiredSet].filter((c) => !activeSwarmTopics.has(c));
    const toLeave = [...activeSwarmTopics].filter((c) => !desiredSet.has(c));
    for (const cell of toLeave) {
      leaveTopic(cell);
      activeSwarmTopics.delete(cell);
    }
    for (const cell of toJoin) {
      joinTopic(cell);
      activeSwarmTopics.add(cell);
    }
  }

  // Relays stand in only while the swarm is sparse.
  const nostrCells = swarmPeerCount < MIN_PEER_THRESHOLD ? desiredSet : new Set<string>();
  const changed =
    nostrCells.size !== activeNostrTopics.size ||
    [...nostrCells].some((c) => !activeNostrTopics.has(c));
  if (changed) {
    nostrSync(nostrCells);
    activeNostrTopics.clear();
    for (const c of nostrCells) activeNostrTopics.add(c);
  }
}

function applyNetworkState(state: NetInfoState): void {
  const details = state.details as { isConnectionExpensive?: boolean } | null;
  const nextMetered = isMeteredConnection(state.type, details?.isConnectionExpensive);
  const nextCellular = state.type === 'cellular';
  if (nextMetered === metered && nextCellular === cellular) return;
  metered = nextMetered;
  cellular = nextCellular;
  // A metered link carries the center cell only.
  if (lastCells.length > 0) syncTopics(lastCells);
  refreshLive();
}

/** Start tracking the link type, trips and CarPlay. */
export function initTopicManager(): void {
  if (networkUnsubscribe) return;
  driving = isDrivingForMesh();
  live = false;
  setNetworkProfile(true);
  storeUnsubscribes = [
    useNavigationStore.subscribe(refreshDriving),
    useCarPlayStore.subscribe(refreshDriving),
  ];
  networkUnsubscribe = NetInfo.addEventListener(applyNetworkState);
  void NetInfo.fetch()
    .then(applyNetworkState)
    .catch(() => {
      // NetInfo unavailable — stay off the mesh.
    });
}

/** Stop tracking and leave every topic. */
export function disposeTopicManager(): void {
  networkUnsubscribe?.();
  networkUnsubscribe = null;
  for (const unsubscribe of storeUnsubscribes) unsubscribe();
  storeUnsubscribes = [];
  driving = false;
  live = false;
  tripOrigin = null;
  pastTripStart = false;
  unsubscribeAll();
}

export function onViewportChange(centerLat: number, centerLng: number): void {
  if (debounceTimer) clearTimeout(debounceTimer);

  debounceTimer = setTimeout(() => {
    // During a trip the map follows the car: it also measures the departure.
    notePosition(centerLat, centerLng);
    lastCells = getVisibleGeohash4Cells(centerLat, centerLng);
    syncTopics(lastCells);
  }, DEBOUNCE_MS);
}

/**
 * The car's position while driving, from the probe collector: with CarPlay
 * the phone's map may not move, so topics follow the car rather than a stale
 * viewport.
 */
export function onDrivingPosition(lat: number, lng: number): void {
  if (!driving) return;
  notePosition(lat, lng);
  const cells = getVisibleGeohash4Cells(lat, lng);
  if (cells[0] === lastCells[0]) return;
  lastCells = cells;
  syncTopics(lastCells);
}

export function unsubscribeAll(): void {
  if (debounceTimer) clearTimeout(debounceTimer);
  lastCells = [];

  for (const cell of activeSwarmTopics) {
    leaveTopic(cell);
  }
  activeSwarmTopics.clear();

  nostrSync(new Set());
  activeNostrTopics.clear();
}

/** Relay (Nostr) cells currently subscribed, for diagnostics. */
export function getNostrTopicCount(): number {
  return activeNostrTopics.size;
}

export function getActiveTopicCount(): number {
  return activeSwarmTopics.size + activeNostrTopics.size;
}
