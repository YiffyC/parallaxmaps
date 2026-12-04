import NetInfo, { type NetInfoState } from '@react-native-community/netinfo';
import { usePeerStore } from '../../stores/peerStore';
import { useSettingsStore } from '../../stores/settingsStore';

let unsubscribe: (() => void) | null = null;

export type ConnectionQuality = 'good' | 'poor' | 'none';

export interface ConnectivityState {
  isConnected: boolean;
  quality: ConnectionQuality;
  type: string | null;
}

let currentState: ConnectivityState = {
  isConnected: true,
  quality: 'good',
  type: null,
};

/** Offline network mode: the app behaves as if there were no connection. */
const OFFLINE_STATE: ConnectivityState = { isConnected: false, quality: 'none', type: 'none' };

function offlineMode(): boolean {
  return useSettingsStore.getState().networkMode === 'offline';
}

export function getConnectivity(): ConnectivityState {
  return offlineMode() ? OFFLINE_STATE : currentState;
}

export function isOnline(): boolean {
  return getConnectivity().isConnected;
}

export function startMonitoring(): void {
  if (unsubscribe) return;

  unsubscribe = NetInfo.addEventListener((state: NetInfoState) => {
    const connected = state.isConnected ?? false;
    const quality = deriveQuality(state);

    currentState = {
      isConnected: connected,
      quality,
      type: state.type,
    };

    usePeerStore.getState().setIsOnline(connected && !offlineMode());
  });
  useSettingsStore.subscribe((state, prev) => {
    if (state.networkMode !== prev.networkMode) {
      usePeerStore.getState().setIsOnline(isOnline());
    }
  });
}

export function stopMonitoring(): void {
  unsubscribe?.();
  unsubscribe = null;
}

export function getConnectionQuality(): ConnectionQuality {
  return getConnectivity().quality;
}

function deriveQuality(state: NetInfoState): ConnectionQuality {
  if (!state.isConnected) return 'none';
  // NetInfo can report connected but unreachable (captive portal / weak link).
  if (state.isInternetReachable === false) return 'none';

  if (state.type === 'wifi' || state.type === 'ethernet') return 'good';

  if (state.type === 'cellular') {
    const details = state.details as { cellularGeneration?: string } | null;
    if (details?.cellularGeneration === '2g' || details?.cellularGeneration === '3g') return 'poor';
    return 'good';
  }

  return 'poor';
}
