import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';

jest.mock('expo-router', () => ({
  useRouter: () => ({ push: jest.fn(), back: jest.fn() }),
  // Settings sections refresh on focus; in a bare render there is no navigator.
  useFocusEffect: (callback: () => void) => {
    const { useEffect } = jest.requireActual('react') as typeof React;
    useEffect(callback, [callback]);
  },
}));

jest.mock('../../src/services/regions/regionRepository', () => ({
  getDownloadedRegions: jest.fn().mockResolvedValue([]),
}));

jest.mock('@expo/vector-icons', () => ({
  Ionicons: () => null,
  MaterialCommunityIcons: () => null,
}));

jest.mock('../../src/native/networkGate', () => ({
  setNativeNetworkMode: jest.fn(),
  setNativeUserDownloadActive: jest.fn(),
}));

jest.mock('../../src/contexts/ThemeContext', () => ({
  useTheme: () => ({
    isDark: false,
    colors: {
      primary: '#0A84FF',
      text: '#000000',
      textSecondary: '#666666',
      border: '#CCCCCC',
      surface: '#F2F2F7',
    },
  }),
}));

const mockShowToast = jest.fn();
jest.mock('../../src/contexts/ToastContext', () => ({
  useToast: () => ({ showToast: mockShowToast }),
}));

jest.mock('../../src/services/places/placeDetailCache', () => ({
  clearPlaceDetailCache: jest.fn().mockResolvedValue(undefined),
  countPlaceDetailCache: jest.fn().mockResolvedValue(0),
}));

jest.mock('../../src/stores/osmAuthStore', () => ({
  useOsmAuthStore: (selector: (s: unknown) => unknown) =>
    selector({
      user: null,
      accessToken: null,
      isLoggingIn: false,
      login: jest.fn(),
      logout: jest.fn(),
    }),
}));

jest.mock('../../src/components/common', () => {
  const mockReact = jest.requireActual('react') as typeof React;
  const { Pressable, Text, View } = jest.requireActual('react-native');
  return {
    Button: ({
      title,
      onPress,
      disabled,
    }: {
      title: string;
      onPress: () => void;
      disabled?: boolean;
    }) =>
      mockReact.createElement(
        Pressable,
        { onPress, disabled, accessibilityLabel: title },
        mockReact.createElement(Text, null, title),
      ),
    SettingsGroup: ({ children, footer }: { children: React.ReactNode; footer?: string }) =>
      mockReact.createElement(
        View,
        null,
        children,
        footer ? mockReact.createElement(Text, null, footer) : null,
      ),
    SettingsRow: ({ title, onPress }: { title: string; onPress?: () => void }) =>
      onPress
        ? mockReact.createElement(Pressable, { onPress, accessibilityLabel: title }, null)
        : null,
    SettingsChoiceRow: ({
      title,
      options,
      onChange,
    }: {
      title: string;
      options: { label: string; value: unknown }[];
      onChange: (value: unknown) => void;
    }) =>
      mockReact.createElement(
        View,
        null,
        options.map((option) =>
          mockReact.createElement(
            Pressable,
            {
              key: String(option.label),
              accessibilityLabel: `${title}: ${option.label}`,
              onPress: () => onChange(option.value),
            },
            mockReact.createElement(Text, null, option.label),
          ),
        ),
      ),
    SFSymbol: () => null,
    SegmentedControl: () => null,
    Modal: ({ children }: { children: React.ReactNode }) =>
      mockReact.createElement(View, null, children),
  };
});

import { SettingsContent } from '../../src/components/settings/SettingsContent';
import { useSettingsStore } from '../../src/stores/settingsStore';
import { allowsCommercialApis, allowsPeerNetwork } from '../../src/services/network/networkMode';

describe('Settings → Network mode', () => {
  beforeEach(() => {
    useSettingsStore.getState().setNetworkMode('full');
  });

  it('switches between Normal, No APIs and Offline and explains each', () => {
    const screen = render(<SettingsContent only={['network']} />);
    expect(screen.getByText(/commercial services \(Mapillary imagery/)).toBeTruthy();

    fireEvent.press(screen.getByLabelText('Mode: No APIs'));
    expect(useSettingsStore.getState().networkMode).toBe('open');
    expect(allowsCommercialApis()).toBe(false);
    expect(allowsPeerNetwork()).toBe(true);
    expect(screen.getByText(/No commercial or keyed service/)).toBeTruthy();

    fireEvent.press(screen.getByLabelText('Mode: Offline'));
    expect(useSettingsStore.getState().networkMode).toBe('offline');
    expect(allowsPeerNetwork()).toBe(false);
    expect(screen.getByText(/No network at all/)).toBeTruthy();

    fireEvent.press(screen.getByLabelText('Mode: Normal'));
    expect(useSettingsStore.getState().networkMode).toBe('full');
  });
});

describe('Settings → About → Version', () => {
  beforeEach(() => {
    useSettingsStore.getState().setDevMode(false);
    mockShowToast.mockClear();
  });

  it('turns developer mode on after seven quick taps, counting down the last three', () => {
    const screen = render(<SettingsContent only={['about']} />);
    const version = screen.getByLabelText('Version');

    for (let i = 0; i < 6; i++) fireEvent.press(version);
    expect(useSettingsStore.getState().devMode).toBe(false);
    expect(mockShowToast.mock.calls.map(([options]) => options.message)).toEqual([
      '3 more taps to turn on developer mode.',
      '2 more taps to turn on developer mode.',
      '1 more tap to turn on developer mode.',
    ]);

    fireEvent.press(version);
    expect(useSettingsStore.getState().devMode).toBe(true);
    expect(mockShowToast).toHaveBeenLastCalledWith({ message: 'Developer mode is on.' });
  });
});
