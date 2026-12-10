import { useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import * as Haptics from 'expo-haptics';
import * as Location from 'expo-location';
import { sharedNearbyRoadLimit } from '../services/speedLimits/nearbyRoadLimit';
import { OverSpeedMonitor, sameDisplayedSpeed } from '../services/navigation/speedAlerts';
import { logDiagnostic } from '../services/diagnostics/diagnosticsLog';

const MPS_TO_MPH = 1 / 0.44704;
const KMH_TO_MPH = 1 / 1.609344;
/** Above this the phone is in a vehicle: the sign shows. */
export const DRIVING_SPEED_MPH = 15 * KMH_TO_MPH;
/** The sign stays this long after the last driving-speed fix (red lights, jams). */
export const DRIVING_HOLD_MS = 3 * 60_000;

export interface FreeDriveSpeed {
  /** Current speed (mph), null when stopped or unknown. */
  speedMph: number | null;
  /** Posted limit of the road under the car (mph), null when unknown. */
  limitMph: number | null;
  over: boolean;
  /** True while the phone looks like it is in a moving vehicle. */
  driving: boolean;
}

const IDLE: FreeDriveSpeed = { speedMph: null, limitMph: null, over: false, driving: false };

/** Pure step of the hook, exported for tests. */
export function nextFreeDriveState(
  prev: FreeDriveSpeed,
  fix: { speedMps: number | null; limitKmh: number | null; now: number },
  lastDrivingAt: number,
  monitor: OverSpeedMonitor,
): { state: FreeDriveSpeed; lastDrivingAt: number } {
  const mph =
    fix.speedMps != null && Number.isFinite(fix.speedMps) && fix.speedMps > 0
      ? fix.speedMps * MPS_TO_MPH
      : null;
  const drivingAt = mph != null && mph >= DRIVING_SPEED_MPH ? fix.now : lastDrivingAt;
  const driving = fix.now - drivingAt <= DRIVING_HOLD_MS;
  if (!driving) {
    monitor.reset();
    return { state: IDLE, lastDrivingAt: drivingAt };
  }
  const limitMph = fix.limitKmh != null ? fix.limitKmh * KMH_TO_MPH : null;
  const over = monitor.update(mph, limitMph);
  const speedMph = mph != null && mph >= 1 ? mph : null;
  return {
    state: {
      speedMph: sameDisplayedSpeed(prev.speedMph, speedMph) ? prev.speedMph : speedMph,
      limitMph: sameDisplayedSpeed(prev.limitMph, limitMph) ? prev.limitMph : limitMph,
      over,
      driving: true,
    },
    lastDrivingAt: drivingAt,
  };
}

/**
 * Speed, posted limit and over-speed state while driving with no trip.
 *
 * Navigation has its own pipeline; this one runs on the map so the limit is
 * always on, route or not. The sign shows once the phone moves at vehicle
 * speed and stays through stops for DRIVING_HOLD_MS. The watcher only runs
 * while `enabled` and the app is in the foreground.
 */
export function useFreeDriveSpeed(enabled: boolean): FreeDriveSpeed {
  const [state, setState] = useState<FreeDriveSpeed>(IDLE);
  const stateRef = useRef<FreeDriveSpeed>(IDLE);
  const monitorRef = useRef(new OverSpeedMonitor());
  const lastDrivingAtRef = useRef(-Infinity);
  const [active, setActive] = useState(AppState.currentState === 'active');

  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => setActive(s === 'active'));
    return () => sub.remove();
  }, []);

  useEffect(() => {
    if (!enabled || !active) {
      stateRef.current = IDLE;
      setState(IDLE);
      monitorRef.current.reset();
      return;
    }
    let cancelled = false;
    let subscription: Location.LocationSubscription | null = null;
    (async () => {
      try {
        const { status } = await Location.getForegroundPermissionsAsync();
        if (cancelled || status !== 'granted') return;
        const sub = await Location.watchPositionAsync(
          { accuracy: Location.Accuracy.BestForNavigation, distanceInterval: 0 },
          (location) => {
            const { latitude, longitude, heading, speed } = location.coords;
            const limitKmh = sharedNearbyRoadLimit.update(
              latitude,
              longitude,
              heading != null && heading >= 0 ? heading : null,
            );
            // Computed outside the state updater: the monitor and the
            // driving clock are side effects and must step once per fix.
            const prev = stateRef.current;
            const next = nextFreeDriveState(
              prev,
              { speedMps: speed, limitKmh, now: Date.now() },
              lastDrivingAtRef.current,
              monitorRef.current,
            );
            lastDrivingAtRef.current = next.lastDrivingAt;
            const s = next.state;
            const same =
              s.speedMph === prev.speedMph &&
              s.limitMph === prev.limitMph &&
              s.over === prev.over &&
              s.driving === prev.driving;
            if (!same) {
              stateRef.current = s;
              setState(s);
            }
          },
        );
        if (cancelled) sub.remove();
        else subscription = sub;
      } catch (error) {
        logDiagnostic('speedLimits', 'warn', 'free-drive watcher failed', {
          error: error instanceof Error ? error.message : String(error),
        });
      }
    })();
    return () => {
      cancelled = true;
      subscription?.remove();
    };
  }, [enabled, active]);

  // Same haptic as navigation, on the rising edge only.
  const wasOverRef = useRef(false);
  useEffect(() => {
    if (state.over && !wasOverRef.current) {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
    }
    wasOverRef.current = state.over;
  }, [state.over]);

  return state;
}
