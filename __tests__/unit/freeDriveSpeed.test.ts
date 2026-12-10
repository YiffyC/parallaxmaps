jest.mock('expo-haptics', () => ({}));
jest.mock('expo-location', () => ({}));
jest.mock('../../src/services/speedLimits/nearbyRoadLimit', () => ({ sharedNearbyRoadLimit: {} }));
jest.mock('../../src/services/diagnostics/diagnosticsLog', () => ({ logDiagnostic: jest.fn() }));

import {
  DRIVING_HOLD_MS,
  nextFreeDriveState,
  type FreeDriveSpeed,
} from '../../src/hooks/useFreeDriveSpeed';
import { OverSpeedMonitor } from '../../src/services/navigation/speedAlerts';

const IDLE: FreeDriveSpeed = { speedMph: null, limitMph: null, over: false, driving: false };
const kmh = (v: number) => v / 3.6;

describe('nextFreeDriveState', () => {
  it('stays hidden at walking speed', () => {
    const { state } = nextFreeDriveState(
      IDLE,
      { speedMps: kmh(5), limitKmh: 50, now: 1000 },
      -Infinity,
      new OverSpeedMonitor(),
    );
    expect(state.driving).toBe(false);
  });

  it('shows the limit and turns red over it while driving with no trip', () => {
    const monitor = new OverSpeedMonitor();
    const { state, lastDrivingAt } = nextFreeDriveState(
      IDLE,
      { speedMps: kmh(90), limitKmh: 50, now: 1000 },
      -Infinity,
      monitor,
    );
    expect(lastDrivingAt).toBe(1000);
    expect(state.driving).toBe(true);
    expect(Math.round(state.limitMph! * 1.609344)).toBe(50);
    expect(state.over).toBe(true);
  });

  it('keeps the sign through a stop, then hides it after the hold', () => {
    const monitor = new OverSpeedMonitor();
    const stopped = nextFreeDriveState(
      IDLE,
      { speedMps: 0, limitKmh: 50, now: 1000 + DRIVING_HOLD_MS - 1 },
      1000,
      monitor,
    );
    expect(stopped.state.driving).toBe(true);
    expect(stopped.state.speedMph).toBeNull();
    expect(stopped.state.over).toBe(false);
    const later = nextFreeDriveState(
      stopped.state,
      { speedMps: 0, limitKmh: 50, now: 1000 + DRIVING_HOLD_MS + 1 },
      1000,
      monitor,
    );
    expect(later.state.driving).toBe(false);
  });

  it('treats an invalid GPS speed (-1) as unknown', () => {
    const { state } = nextFreeDriveState(
      IDLE,
      { speedMps: -1, limitKmh: 50, now: 1000 },
      900,
      new OverSpeedMonitor(),
    );
    expect(state.speedMph).toBeNull();
    expect(state.over).toBe(false);
  });
});
