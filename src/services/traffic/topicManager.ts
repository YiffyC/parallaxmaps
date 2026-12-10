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

const DEBOUNCE_MS = 500;

const activeSwarmTopics = new Set<string>();
const activeNostrTopics = new Set<string>();
let debounceTimer: ReturnType<typeof setTimeout> | null = null;
let networkUnsubscribe: (() => void) | null = null;
let metered = false;
/** Last viewport cells, replayed when the network profile changes. */
let lastCells: string[] = [];
/**
 * The traffic mesh only runs while driving (a trip, or CarPlay connected).
 *
 * Joining a geohash4 topic publishes this device's IP to anyone who looks the
 * topic up, and the cells are public and few enough to watch all of them. At
 * rest that is mostly a home Wi-Fi IP tied to the ~39 km cell around it. While
 * driving the phone is usually on cellular, where carrier NAT mixes its IP with
 * other subscribers'. Off the road, traffic is read from relays only.
 */
let driving = false;
let storeUnsubscribes: Array<() => void> = [];

/** True while a trip is running or CarPlay is connected. */
export function isDrivingForMesh(): boolean {
  return useNavigationStore.getState().isNavigating || useCarPlayStore.getState().connected;
}

/**
 * Whether this device announces itself on its topics. Only while driving:
 * someone has to announce or no one can connect, and a moving phone on
 * cellular is the least identifying place to do it. The worklet reads the
 * profile's "metered" flag as "do not announce, drop inbound peers".
 */
function applyAnnounceProfile(): void {
  setNetworkProfile(!driving);
}

function refreshDriving(): void {
  const next = isDrivingForMesh();
  if (next === driving) return;
  driving = next;
  applyAnnounceProfile();
  syncTopics(lastCells);
}

function getVisibleGeohash4Cells(centerLat: number, centerLng: number): string[] {
  // Use geohash4 precision (~39km × 20km cells) for traffic topic discovery
  const center = geohashEncode(centerLat, centerLng, 4);
  return [center, ...geohashNeighbors(center)];
}

/**
 * Sync Hyperswarm topics: join new cells, leave old ones.
 * Simultaneously sync Nostr subscriptions for fallback.
 */
function syncTopics(desiredCells: string[]): void {
  const desiredSet = new Set(selectTrafficCells(desiredCells, metered));
  const swarmCells = driving ? desiredSet : new Set<string>();
  const swarmPeerCount = useTrafficStore.getState().swarmPeerCount;

  // Always join Hyperswarm topics (primary)
  if (isSwarmStarted()) {
    const toJoin = [...swarmCells].filter((c) => !activeSwarmTopics.has(c));
    const toLeave = [...activeSwarmTopics].filter((c) => !swarmCells.has(c));

    for (const cell of toLeave) {
      leaveTopic(cell);
      activeSwarmTopics.delete(cell);
    }
    for (const cell of toJoin) {
      joinTopic(cell);
      activeSwarmTopics.add(cell);
    }
  }

  // Nostr fallback — only subscribe when Hyperswarm peers are sparse
  if (!driving || swarmPeerCount < MIN_PEER_THRESHOLD) {
    nostrSync(desiredSet);
    for (const c of desiredSet) activeNostrTopics.add(c);
    for (const c of activeNostrTopics) {
      if (!desiredSet.has(c)) activeNostrTopics.delete(c);
    }
  } else {
    // Have enough swarm peers — unsubscribe from Nostr
    if (activeNostrTopics.size > 0) {
      nostrSync(new Set());
      activeNostrTopics.clear();
    }
  }
}

function applyNetworkState(state: NetInfoState): void {
  const details = state.details as { isConnectionExpensive?: boolean } | null;
  const nextMetered = isMeteredConnection(state.type, details?.isConnectionExpensive);
  if (nextMetered === metered) return;

  metered = nextMetered;
  // A metered link carries the center cell only. Whether this device
  // announces itself follows driving, not the link (applyAnnounceProfile).
  if (lastCells.length > 0) syncTopics(lastCells);
}

/** Start tracking the link type so the mesh can degrade on cellular. */
export function initTopicManager(): void {
  if (networkUnsubscribe) return;
  driving = isDrivingForMesh();
  applyAnnounceProfile();
  storeUnsubscribes = [
    useNavigationStore.subscribe(refreshDriving),
    useCarPlayStore.subscribe(refreshDriving),
  ];
  networkUnsubscribe = NetInfo.addEventListener(applyNetworkState);
  void NetInfo.fetch()
    .then(applyNetworkState)
    .catch(() => {
      // NetInfo unavailable — stay on the unmetered profile.
    });
}

/** Stop tracking the link type and leave every topic. */
export function disposeTopicManager(): void {
  networkUnsubscribe?.();
  networkUnsubscribe = null;
  for (const unsubscribe of storeUnsubscribes) unsubscribe();
  storeUnsubscribes = [];
  unsubscribeAll();
}

export function onViewportChange(centerLat: number, centerLng: number): void {
  if (debounceTimer) clearTimeout(debounceTimer);

  debounceTimer = setTimeout(() => {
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

export function getActiveTopicCount(): number {
  return activeSwarmTopics.size + activeNostrTopics.size;
}
