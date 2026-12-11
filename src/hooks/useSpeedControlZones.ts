import { useEffect, useSyncExternalStore } from 'react';
import {
  getControlZoneStatus,
  holdControlZoneSession,
  subscribeControlZoneStatus,
} from '../services/speedCameras/controlZoneSession';
import type { ControlZoneStatus } from '../services/speedCameras/controlZones';

export { RETRY_UNCOVERED_MS } from '../services/speedCameras/controlZoneSession';

/**
 * Speed-camera control zone for the active trip: which zone the car is in or
 * approaching, or null. Off when the "Speed check zones" setting is off.
 *
 * The work (camera corridor, zones, ribbon, voice prompts) lives in the
 * headless `controlZoneSession`, which also runs during a trip started from
 * CarPlay with no phone screen; this hook holds the session while `navigating`
 * and renders its status.
 */
export function useSpeedControlZones(navigating: boolean): ControlZoneStatus | null {
  useEffect(() => {
    if (!navigating) return;
    return holdControlZoneSession();
  }, [navigating]);
  const status = useSyncExternalStore(subscribeControlZoneStatus, getControlZoneStatus);
  return navigating ? status : null;
}
