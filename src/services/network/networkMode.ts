import { useSettingsStore, type NetworkMode } from '../../stores/settingsStore';
import { setNativeNetworkMode, setNativeUserDownloadActive } from '../../native/networkGate';

/**
 * The user's network mode (Settings → Network) and what it allows.
 *
 * - `full`: everything, the default.
 * - `open`: no commercial or keyed API (TomTom, Google, Mapillary/Meta, Apple
 *   MapKit and geocoding, Yelp/TripAdvisor, keyed transit APIs). The P2P mesh
 *   and open community services (OpenFreeMap, OSM, Transitous, Mangrove…) stay.
 * - `offline`: no network but loopback. A download the user starts runs as in
 *   `open` while it lasts (`runUserInitiatedNetwork`).
 *
 * Enforcement is layered: the native gate (`PolarisNetworkGate`, iOS) refuses
 * forbidden HTTP requests for the whole process; the checks below stop the
 * work early, and cover what the gate cannot see (P2P sockets, Apple MapKit and
 * geocoding, WebViews).
 */

let userDownloads = 0;
let initialized = false;
const listeners = new Set<(mode: NetworkMode) => void>();

export function getNetworkMode(): NetworkMode {
  return useSettingsStore.getState().networkMode ?? 'full';
}

/** Commercial or keyed APIs: only in `full`. */
export function allowsCommercialApis(): boolean {
  return getNetworkMode() === 'full';
}

/** Open community services (and our own config/catalog): not in `offline`, unless the user is downloading. */
export function allowsCommunityServices(): boolean {
  return getNetworkMode() !== 'offline' || userDownloads > 0;
}

/** The decentralised mesh (Hyperswarm, Hyperdrive, Nostr and Gun relays): not in `offline`. */
export function allowsPeerNetwork(): boolean {
  return getNetworkMode() !== 'offline';
}

/** Any network at all, for automatic background work. */
export function allowsAutomaticNetwork(): boolean {
  return getNetworkMode() !== 'offline';
}

export function subscribeNetworkMode(listener: (mode: NetworkMode) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * Runs a download the user asked for. In `offline` mode the network opens (as
 * in `open`: commercial APIs stay blocked) until `fn` settles.
 */
export async function runUserInitiatedNetwork<T>(fn: () => Promise<T>): Promise<T> {
  userDownloads += 1;
  setNativeUserDownloadActive(true);
  try {
    return await fn();
  } finally {
    userDownloads -= 1;
    setNativeUserDownloadActive(false);
  }
}

/**
 * Pushes the mode to the native gate now and on every change. Called at
 * bundle start; idempotent. (The gate also restores the last mode itself at
 * launch, before JS runs.)
 */
export function initNetworkMode(): void {
  if (initialized) return;
  initialized = true;
  let current = getNetworkMode();
  setNativeNetworkMode(current);
  console.log(`[NetworkMode] ${current}`);
  useSettingsStore.subscribe((state) => {
    const next = state.networkMode ?? 'full';
    if (next === current) return;
    current = next;
    setNativeNetworkMode(next);
    console.log(`[NetworkMode] ${next}`);
    for (const listener of listeners) listener(next);
  });
}

/** Tests only. */
export function __resetNetworkMode(): void {
  userDownloads = 0;
  initialized = false;
  listeners.clear();
}
