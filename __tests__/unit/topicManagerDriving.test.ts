/**
 * Live traffic topics (swarm and relay) are joined only on the road: driving,
 * on cellular, and past the drive's first TRIP_BUFFER_METERS. The device
 * announces itself only then.
 */
jest.mock('../../src/services/traffic/hyperswarmBridge', () => ({
  joinTopic: jest.fn(),
  leaveTopic: jest.fn(),
  isStarted: jest.fn(() => true),
  setNetworkProfile: jest.fn(),
}));
jest.mock('../../src/services/traffic/nostrFallback', () => ({ syncSubscriptions: jest.fn() }));
jest.mock('@react-native-community/netinfo', () => ({
  __esModule: true,
  default: {
    addEventListener: jest.fn(() => jest.fn()),
    fetch: jest.fn(() => new Promise(() => {})),
  },
}));

import NetInfo from '@react-native-community/netinfo';
import * as bridge from '../../src/services/traffic/hyperswarmBridge';
import { syncSubscriptions } from '../../src/services/traffic/nostrFallback';
import { useCarPlayStore } from '../../src/stores/carPlayStore';
import { useNavigationStore } from '../../src/stores/navigationStore';
import {
  disposeTopicManager,
  initTopicManager,
  isLiveTrafficActive,
  onDrivingPosition,
  onViewportChange,
} from '../../src/services/traffic/topicManager';

const mockBridge = bridge as jest.Mocked<typeof bridge>;
const mockNostrSync = syncSubscriptions as jest.Mock;
const HOME = { lat: 48.8566, lng: 2.3522 };
/** ~1.1 km north of HOME: past the 800 m departure zone. */
const AWAY = { lat: 48.8666, lng: 2.3522 };

function network(type: 'wifi' | 'cellular') {
  const listener = (NetInfo.addEventListener as jest.Mock).mock.calls.at(-1)![0];
  listener({ type, details: {} });
}

function lastNostrCells(): Set<string> {
  const call = mockNostrSync.mock.calls.at(-1);
  return call ? (call[0] as Set<string>) : new Set();
}

beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  mockBridge.isStarted.mockReturnValue(true);
  useNavigationStore.setState({ isNavigating: false });
  useCarPlayStore.getState().setConnected(false);
  initTopicManager();
});

afterEach(() => {
  disposeTopicManager();
  jest.useRealTimers();
});

function viewport(at = HOME) {
  onViewportChange(at.lat, at.lng);
  jest.advanceTimersByTime(600);
}

it('joins nothing at rest, swarm or relay, and does not announce', () => {
  network('wifi');
  viewport();
  expect(mockBridge.joinTopic).not.toHaveBeenCalled();
  expect(lastNostrCells().size).toBe(0);
  expect(mockBridge.setNetworkProfile).toHaveBeenLastCalledWith(true);
  expect(isLiveTrafficActive()).toBe(false);
});

it('stays off during the first 800 m of a trip, then joins on cellular', () => {
  network('cellular');
  useNavigationStore.setState({ isNavigating: true });
  onDrivingPosition(HOME.lat, HOME.lng);
  expect(mockBridge.joinTopic).not.toHaveBeenCalled();

  onDrivingPosition(AWAY.lat, AWAY.lng);
  expect(isLiveTrafficActive()).toBe(true);
  expect(mockBridge.joinTopic).toHaveBeenCalledWith('u09t');
  expect(mockBridge.setNetworkProfile).toHaveBeenLastCalledWith(false);
  // The swarm is still sparse: relays stand in for the same cells.
  expect(lastNostrCells().has('u09t')).toBe(true);
});

it('never joins while the phone is still on Wi-Fi, even far from the start', () => {
  network('wifi');
  useNavigationStore.setState({ isNavigating: true });
  onDrivingPosition(HOME.lat, HOME.lng);
  onDrivingPosition(AWAY.lat, AWAY.lng);
  expect(mockBridge.joinTopic).not.toHaveBeenCalled();

  // Leaving the home Wi-Fi for cellular opens the gate.
  network('cellular');
  expect(mockBridge.joinTopic).toHaveBeenCalled();
});

it('leaves everything when the trip ends, and measures the next one from scratch', () => {
  network('cellular');
  useNavigationStore.setState({ isNavigating: true });
  onDrivingPosition(HOME.lat, HOME.lng);
  onDrivingPosition(AWAY.lat, AWAY.lng);
  const joined = mockBridge.joinTopic.mock.calls.length;

  useNavigationStore.setState({ isNavigating: false });
  expect(mockBridge.leaveTopic).toHaveBeenCalledTimes(joined);
  expect(lastNostrCells().size).toBe(0);
  expect(mockBridge.setNetworkProfile).toHaveBeenLastCalledWith(true);

  useNavigationStore.setState({ isNavigating: true });
  onDrivingPosition(AWAY.lat, AWAY.lng);
  expect(isLiveTrafficActive()).toBe(false);
});

it('counts CarPlay as driving', () => {
  network('cellular');
  useCarPlayStore.getState().setConnected(true);
  onDrivingPosition(HOME.lat, HOME.lng);
  onDrivingPosition(AWAY.lat, AWAY.lng);
  expect(mockBridge.joinTopic).toHaveBeenCalledWith('u09t');
});

it('ignores the car position when not driving', () => {
  network('cellular');
  onDrivingPosition(HOME.lat, HOME.lng);
  onDrivingPosition(AWAY.lat, AWAY.lng);
  expect(mockBridge.joinTopic).not.toHaveBeenCalled();
});
