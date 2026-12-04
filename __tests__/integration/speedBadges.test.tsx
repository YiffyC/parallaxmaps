import React from 'react';
import { render } from '@testing-library/react-native';

jest.mock('react-native-mmkv', () => ({
  MMKV: jest.fn().mockImplementation(() => ({
    getString: jest.fn(),
    set: jest.fn(),
    delete: jest.fn(),
  })),
}));
jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(),
  setItemAsync: jest.fn(),
  deleteItemAsync: jest.fn(),
}));
jest.mock('expo-crypto', () => ({ randomUUID: jest.fn() }));
jest.mock('../../src/components/common/GlassView', () => {
  const { View } = jest.requireActual('react-native');
  return { GlassView: View };
});

import { SpeedBadges } from '../../src/components/navigation/SpeedBadges';
import { useSettingsStore } from '../../src/stores/settingsStore';

describe('SpeedBadges (CarPlay-style speed and limit)', () => {
  beforeEach(() => {
    useSettingsStore.setState({ useMetric: true });
  });

  it('shows the speed with its unit and the round km/h limit sign', () => {
    // 31.07 mph ≈ 50 km/h, 49.71 mph ≈ 80 km/h.
    const screen = render(<SpeedBadges speedLimitMph={31.07} speedMph={49.71} over />);
    expect(screen.getByText('80')).toBeTruthy();
    expect(screen.getByText('km/h')).toBeTruthy();
    expect(screen.getByText('50')).toBeTruthy();
    expect(screen.getByLabelText(/over the speed limit/)).toBeTruthy();
  });

  it('uses the US plate in mph', () => {
    useSettingsStore.setState({ useMetric: false });
    const screen = render(<SpeedBadges speedLimitMph={55} speedMph={48} over={false} />);
    expect(screen.getByText(/SPEED/)).toBeTruthy();
    expect(screen.getByText('55')).toBeTruthy();
    expect(screen.getByText('48')).toBeTruthy();
    expect(screen.queryByLabelText(/over the speed limit/)).toBeNull();
  });

  it('renders nothing when stopped and no limit is known', () => {
    const screen = render(<SpeedBadges speedLimitMph={null} speedMph={0.4} over={false} />);
    expect(screen.toJSON()).toBeNull();
  });

  it('shows the sign alone while stationary', () => {
    const screen = render(<SpeedBadges speedLimitMph={31.07} speedMph={null} over={false} />);
    expect(screen.getByText('50')).toBeTruthy();
    expect(screen.queryByText('km/h')).toBeNull();
  });
});
