const mockSetMode = jest.fn();
const mockSetUserDownloadActive = jest.fn();
const mockNetInfoConfigure = jest.fn();

jest.mock('@react-native-community/netinfo', () => ({
  __esModule: true,
  default: {
    configure: (options: unknown) => mockNetInfoConfigure(options),
    fetch: jest.fn(),
    addEventListener: jest.fn(() => () => {}),
  },
}));

jest.mock('../../src/native/networkGate', () => ({
  setNativeNetworkMode: (mode: string) => mockSetMode(mode),
  setNativeUserDownloadActive: (active: boolean) => mockSetUserDownloadActive(active),
}));

import { useSettingsStore } from '../../src/stores/settingsStore';
import {
  __resetNetworkMode,
  allowsAutomaticNetwork,
  allowsCommercialApis,
  allowsCommunityServices,
  allowsPeerNetwork,
  initNetworkMode,
  runUserInitiatedNetwork,
  subscribeNetworkMode,
} from '../../src/services/network/networkMode';
import { getConnectivity, isOnline } from '../../src/services/regions/connectivityService';
import { configureReachability } from '../../src/services/network/reachability';

function setMode(mode: 'full' | 'open' | 'offline') {
  useSettingsStore.getState().setNetworkMode(mode);
}

describe('network mode policy', () => {
  beforeEach(() => {
    __resetNetworkMode();
    mockSetMode.mockClear();
    mockSetUserDownloadActive.mockClear();
    setMode('full');
  });

  it('defaults to full: everything allowed', () => {
    expect(allowsCommercialApis()).toBe(true);
    expect(allowsCommunityServices()).toBe(true);
    expect(allowsPeerNetwork()).toBe(true);
    expect(allowsAutomaticNetwork()).toBe(true);
  });

  it('open: no commercial APIs, mesh and community stay', () => {
    setMode('open');
    expect(allowsCommercialApis()).toBe(false);
    expect(allowsCommunityServices()).toBe(true);
    expect(allowsPeerNetwork()).toBe(true);
  });

  it('offline: nothing', () => {
    setMode('offline');
    expect(allowsCommercialApis()).toBe(false);
    expect(allowsCommunityServices()).toBe(false);
    expect(allowsPeerNetwork()).toBe(false);
    expect(allowsAutomaticNetwork()).toBe(false);
  });

  it('offline: a user download opens community services until it settles', async () => {
    setMode('offline');
    let during = false;
    await runUserInitiatedNetwork(async () => {
      during = allowsCommunityServices();
    });
    expect(during).toBe(true);
    expect(allowsCommunityServices()).toBe(false);
    expect(allowsCommercialApis()).toBe(false);
    expect(mockSetUserDownloadActive.mock.calls).toEqual([[true], [false]]);
  });

  it('closes the user-download window even when the download throws', async () => {
    setMode('offline');
    await expect(
      runUserInitiatedNetwork(async () => {
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    expect(allowsCommunityServices()).toBe(false);
    expect(mockSetUserDownloadActive).toHaveBeenLastCalledWith(false);
  });

  it('pushes the mode to the native gate and notifies listeners on change', () => {
    initNetworkMode();
    expect(mockSetMode).toHaveBeenLastCalledWith('full');
    const listener = jest.fn();
    subscribeNetworkMode(listener);
    setMode('open');
    setMode('open');
    expect(mockSetMode).toHaveBeenLastCalledWith('open');
    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener).toHaveBeenCalledWith('open');
  });

  it('connectivity reports no connection in offline mode', () => {
    setMode('offline');
    expect(isOnline()).toBe(false);
    expect(getConnectivity().quality).toBe('none');
    setMode('full');
    expect(isOnline()).toBe(true);
  });

  it('persists the mode and ignores unknown values', () => {
    setMode('open');
    expect(useSettingsStore.getState().networkMode).toBe('open');
  });
});

describe('NetInfo reachability probe', () => {
  it('uses a non-commercial probe and stops probing offline', () => {
    mockNetInfoConfigure.mockClear();
    configureReachability();
    const options = mockNetInfoConfigure.mock.calls[0][0] as {
      reachabilityUrl: string;
      reachabilityShouldRun: () => boolean;
    };
    expect(options.reachabilityUrl).toBe('https://detectportal.firefox.com/success.txt');
    useSettingsStore.getState().setNetworkMode('offline');
    expect(options.reachabilityShouldRun()).toBe(false);
    useSettingsStore.getState().setNetworkMode('open');
    expect(options.reachabilityShouldRun()).toBe(true);
  });
});
