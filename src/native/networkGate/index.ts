import { NativeModules, Platform } from 'react-native';
import type { NetworkMode } from '../../stores/settingsStore';

interface PolarisNetworkGateNative {
  setMode(mode: NetworkMode): void;
  setUserDownloadActive(active: boolean): void;
  blockedCount(): number;
  currentMode(): NetworkMode;
}

/** iOS URLProtocol gate (`plugins/native/PolarisMaps/PolarisNetworkGate.m`); null elsewhere. */
const NativeGate: PolarisNetworkGateNative | null =
  Platform.OS === 'ios' ? (NativeModules.PolarisNetworkGate ?? null) : null;

export function setNativeNetworkMode(mode: NetworkMode): void {
  NativeGate?.setMode(mode);
}

export function setNativeUserDownloadActive(active: boolean): void {
  NativeGate?.setUserDownloadActive(active);
}

/** Requests the native gate has refused since launch (0 without the module). */
export function nativeBlockedCount(): number {
  try {
    return NativeGate?.blockedCount() ?? 0;
  } catch {
    return 0;
  }
}

export function isNativeNetworkGateAvailable(): boolean {
  return NativeGate !== null;
}
