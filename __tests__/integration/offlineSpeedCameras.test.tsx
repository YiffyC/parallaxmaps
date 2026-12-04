import React from 'react';
import { Alert } from 'react-native';
import { fireEvent, render, waitFor } from '@testing-library/react-native';

jest.mock('../../src/services/diagnostics/diagnosticsLog', () => ({ logDiagnostic: jest.fn() }));
jest.mock('../../src/services/overpassClient', () => ({ overpassFetch: jest.fn() }));
jest.mock('../../src/services/regions/regionRepository', () => ({
  getDownloadedRegions: jest.fn(),
}));
jest.mock('../../src/contexts/ThemeContext', () => {
  const theme = {
    isDark: false,
    colors: {
      background: '#FFFFFF',
      surface: '#F2F2F7',
      border: '#CCCCCC',
      text: '#000000',
      textSecondary: '#666666',
      primary: '#0A84FF',
      error: '#FF3B30',
    },
  };
  return { useTheme: () => theme };
});

const mockFiles = new Map<string, string>();
jest.mock('expo-file-system/legacy', () => ({
  documentDirectory: '/docs/',
  getInfoAsync: jest.fn(async (path: string) => ({
    exists: [...mockFiles.keys()].some((k) => k.startsWith(path)),
  })),
  readDirectoryAsync: jest.fn(async (dir: string) =>
    [...mockFiles.keys()].filter((k) => k.startsWith(dir)).map((k) => k.slice(dir.length)),
  ),
  readAsStringAsync: jest.fn(async (path: string) => mockFiles.get(path) ?? ''),
  writeAsStringAsync: jest.fn(async (path: string, value: string) => {
    mockFiles.set(path, value);
  }),
  makeDirectoryAsync: jest.fn(async () => undefined),
  deleteAsync: jest.fn(async (path: string) => {
    for (const key of [...mockFiles.keys()]) if (key.startsWith(path)) mockFiles.delete(key);
  }),
}));

import { OfflineSpeedCameraSection } from '../../src/components/regions/OfflineSpeedCameraSection';
import { overpassFetch } from '../../src/services/overpassClient';
import { getDownloadedRegions } from '../../src/services/regions/regionRepository';
import { useSettingsStore } from '../../src/stores/settingsStore';
import {
  __resetSharedSpeedCameraCache,
  sharedSpeedCameraCache,
} from '../../src/services/speedCameras/cameraFetcher';
import { __resetOfflineCameraStore } from '../../src/services/speedCameras/offlineCameraStore';
import { t } from '../../src/i18n';

const NIEVRE = {
  id: 'fr-nievre',
  name: 'Nièvre',
  bounds: { minLat: 46.6, maxLat: 47.6, minLng: 2.8, maxLng: 4.2 },
};
const CAMERA = {
  type: 'node',
  id: 7,
  lat: 47.0,
  lon: 3.25,
  tags: { highway: 'speed_camera', maxspeed: '80' },
};
// ~11 km east along lat 47, through the camera, inside the Nièvre.
const ROUTE: [number, number][] = Array.from({ length: 101 }, (_, i) => [3.2 + i * 0.001, 47.0]);

beforeEach(() => {
  jest.clearAllMocks();
  mockFiles.clear();
  __resetOfflineCameraStore();
  __resetSharedSpeedCameraCache();
  useSettingsStore.setState({ speedCameraOfflineEnabled: false });
  (getDownloadedRegions as jest.Mock).mockResolvedValue([NIEVRE]);
  (overpassFetch as jest.Mock).mockResolvedValue({ elements: [CAMERA] });
});

it('is off by default and stores nothing until the user opts in', async () => {
  const screen = render(<OfflineSpeedCameraSection regions={[NIEVRE]} />);
  expect(screen.getByLabelText(t('Store speed check zones offline')).props.value).toBe(false);
  expect(screen.queryByText(NIEVRE.name)).toBeNull();
  expect(overpassFetch).not.toHaveBeenCalled();
});

it('downloads the zones of downloaded regions when switched on, then trips need no request', async () => {
  const screen = render(<OfflineSpeedCameraSection regions={[NIEVRE]} />);

  fireEvent(screen.getByLabelText(t('Store speed check zones offline')), 'valueChange', true);

  await waitFor(() =>
    expect(screen.getByText(new RegExp(t('{count} cameras', { count: 1 })))).toBeTruthy(),
  );
  expect(screen.getByText(NIEVRE.name)).toBeTruthy();
  expect(useSettingsStore.getState().speedCameraOfflineEnabled).toBe(true);
  expect(overpassFetch).toHaveBeenCalledTimes(1);
  expect((overpassFetch as jest.Mock).mock.calls[0][0].query).toContain('(46.60000,2.80000');

  // A trip through the region: answered from the stored pack, no network.
  (overpassFetch as jest.Mock).mockClear();
  const cache = sharedSpeedCameraCache();
  const cameras = await cache.camerasFor(ROUTE);
  expect(cameras).toHaveLength(1);
  expect(overpassFetch).not.toHaveBeenCalled();
  expect(cache.offlineSamples).toBeGreaterThan(0);
});

it('ignores stored packs while the setting is off', async () => {
  useSettingsStore.setState({ speedCameraOfflineEnabled: true });
  const screen = render(<OfflineSpeedCameraSection regions={[NIEVRE]} />);
  fireEvent.press(
    screen.getByLabelText(t('Download speed check zones for {region}', { region: NIEVRE.name })),
  );
  await waitFor(() => expect(mockFiles.size).toBe(1));

  useSettingsStore.setState({ speedCameraOfflineEnabled: false });
  (overpassFetch as jest.Mock).mockClear();
  await sharedSpeedCameraCache().camerasFor(ROUTE);
  expect(overpassFetch).toHaveBeenCalledTimes(1);
});

it('shows a failed region and lets the user retry', async () => {
  useSettingsStore.setState({ speedCameraOfflineEnabled: true });
  (overpassFetch as jest.Mock).mockRejectedValueOnce(new Error('cooling down'));
  const screen = render(<OfflineSpeedCameraSection regions={[NIEVRE]} />);
  const download = t('Download speed check zones for {region}', { region: NIEVRE.name });

  fireEvent.press(screen.getByLabelText(download));
  await waitFor(() => expect(screen.getByText(t('Download failed'))).toBeTruthy());

  fireEvent.press(screen.getByLabelText(download));
  await waitFor(() =>
    expect(screen.getByText(new RegExp(t('{count} cameras', { count: 1 })))).toBeTruthy(),
  );
});

it('asks before deleting the stored zones when switched off', async () => {
  useSettingsStore.setState({ speedCameraOfflineEnabled: true });
  const alert = jest.spyOn(Alert, 'alert').mockImplementation((_title, _msg, buttons) => {
    buttons?.find((b) => b.style === 'destructive')?.onPress?.();
  });
  const screen = render(<OfflineSpeedCameraSection regions={[NIEVRE]} />);
  fireEvent.press(
    screen.getByLabelText(t('Download speed check zones for {region}', { region: NIEVRE.name })),
  );
  await waitFor(() => expect(mockFiles.size).toBe(1));

  fireEvent(screen.getByLabelText(t('Store speed check zones offline')), 'valueChange', false);

  expect(alert).toHaveBeenCalledTimes(1);
  await waitFor(() => expect(useSettingsStore.getState().speedCameraOfflineEnabled).toBe(false));
  await waitFor(() => expect(mockFiles.size).toBe(0));
  alert.mockRestore();
});

it('offers the whole country without any downloaded region, and trips there need no request', async () => {
  useSettingsStore.setState({ speedCameraOfflineEnabled: true });
  const screen = render(<OfflineSpeedCameraSection regions={[]} countryCode="FR" />);
  const label = t('Download speed check zones for {region}', {
    region: t('All of {country}', { country: t('France') }),
  });

  fireEvent.press(screen.getByLabelText(label));

  await waitFor(() =>
    expect(screen.getByText(new RegExp(t('{count} cameras', { count: 1 })))).toBeTruthy(),
  );
  // One request per tile: France is 16 tiles.
  expect(overpassFetch).toHaveBeenCalledTimes(16);

  (overpassFetch as jest.Mock).mockClear();
  const cache = sharedSpeedCameraCache();
  expect(await cache.camerasFor(ROUTE)).toHaveLength(1);
  expect(overpassFetch).not.toHaveBeenCalled();
});
