/**
 * The traffic mesh (Hyperswarm topics) only runs while driving, and the device
 * only announces itself then. At rest, traffic is read from relays.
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
    fetch: jest.fn(() => Promise.resolve({ type: 'wifi', details: {} })),
  },
}));

import * as bridge from '../../src/services/traffic/hyperswarmBridge';
import { syncSubscriptions } from '../../src/services/traffic/nostrFallback';
import { useCarPlayStore } from '../../src/stores/carPlayStore';
import { useNavigationStore } from '../../src/stores/navigationStore';
import {
  disposeTopicManager,
  initTopicManager,
  onDrivingPosition,
  onViewportChange,
} from '../../src/services/traffic/topicManager';

const mockBridge = bridge as jest.Mocked<typeof bridge>;
const mockNostrSync = syncSubscriptions as jest.Mock;
const PARIS = { lat: 48.8566, lng: 2.3522 };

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

function viewport() {
  onViewportChange(PARIS.lat, PARIS.lng);
  jest.advanceTimersByTime(600);
}

it('joins no swarm topic at rest and reads traffic from relays', () => {
  viewport();
  expect(mockBridge.joinTopic).not.toHaveBeenCalled();
  // Not announcing: the worklet's "metered" flag means "do not announce".
  expect(mockBridge.setNetworkProfile).toHaveBeenLastCalledWith(true);
  expect(mockNostrSync).toHaveBeenLastCalledWith(expect.any(Set));
  expect((mockNostrSync.mock.calls.at(-1)![0] as Set<string>).size).toBeGreaterThan(0);
});

it('joins and announces when a trip starts, leaves when it ends', () => {
  viewport();
  useNavigationStore.setState({ isNavigating: true });
  expect(mockBridge.setNetworkProfile).toHaveBeenLastCalledWith(false);
  expect(mockBridge.joinTopic).toHaveBeenCalled();

  const joined = mockBridge.joinTopic.mock.calls.length;
  useNavigationStore.setState({ isNavigating: false });
  expect(mockBridge.leaveTopic).toHaveBeenCalledTimes(joined);
  expect(mockBridge.setNetworkProfile).toHaveBeenLastCalledWith(true);
});

it('counts CarPlay as driving and follows the car, not the viewport', () => {
  useCarPlayStore.getState().setConnected(true);
  onDrivingPosition(PARIS.lat, PARIS.lng);
  expect(mockBridge.joinTopic).toHaveBeenCalledWith('u09t');
});

it('ignores the car position when not driving', () => {
  onDrivingPosition(PARIS.lat, PARIS.lng);
  expect(mockBridge.joinTopic).not.toHaveBeenCalled();
});
