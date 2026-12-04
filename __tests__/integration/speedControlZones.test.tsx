import React from 'react';
import { act, render, waitFor } from '@testing-library/react-native';

jest.mock('../../src/services/diagnostics/diagnosticsLog', () => ({ logDiagnostic: jest.fn() }));
jest.mock('../../src/services/overpassClient', () => ({ overpassFetch: jest.fn() }));
jest.mock('../../src/services/tts', () => ({ speakInstruction: jest.fn() }));
jest.mock('../../src/services/navigation/trackingService', () => ({ getRouteCoords: jest.fn() }));

import { ControlZoneBanner } from '../../src/components/navigation/ControlZoneBanner';
import { RETRY_UNCOVERED_MS, useSpeedControlZones } from '../../src/hooks/useSpeedControlZones';
import { overpassFetch } from '../../src/services/overpassClient';
import { speakInstruction } from '../../src/services/tts';
import { getRouteCoords } from '../../src/services/navigation/trackingService';
import { useNavigationTrackingStore } from '../../src/stores/navigationTrackingStore';
import { useSettingsStore } from '../../src/stores/settingsStore';
import { useTrafficStore } from '../../src/stores/trafficStore';
import { buildControlZones } from '../../src/services/speedCameras/controlZones';
import { projectRouteDistance } from '../../src/services/traffic/congestionAhead';
import { controlZoneText, spokenSpeedLimit } from '../../src/services/speedCameras/controlZoneText';
import { __resetSharedSpeedCameraCache } from '../../src/services/speedCameras/cameraFetcher';
import { usePreviewControlZones } from '../../src/hooks/usePreviewControlZones';
import {
  __resetControlZoneSession,
  controlZoneLimitMph,
  initControlZoneSession,
} from '../../src/services/speedCameras/controlZoneSession';
import { useNavigationStore } from '../../src/stores/navigationStore';
import { encodePolyline } from '../../src/utils/polyline';

// Wording follows the machine locale; match on it rather than on English.
const WORDING = controlZoneText();
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const prefixOf = (format: (distance: string) => string) => format('\u0000').split('\u0000')[0];
const APPROACHING = new RegExp(`^${escape(prefixOf(WORDING.approaching))}`);
const INSIDE = new RegExp(`^${escape(prefixOf(WORDING.inside))}`);
const ANY_BANNER = new RegExp(`${APPROACHING.source}|${INSIDE.source}`);

// ~22 km straight route east along the equator; a 90 km/h camera at ~11 km.
const ROUTE: [number, number][] = Array.from({ length: 201 }, (_, i) => [i * 0.001, 0]);
const CAMERA = { type: 'node', id: 99, lat: 0, lon: 0.1, tags: { maxspeed: '90' } };
const ZONE = buildControlZones(ROUTE, [{ id: 'node/99', lat: 0, lng: 0.1, maxspeedKmh: 90 }])[0];
const LNG_PER_METER = 0.2 / 22_263.9;

function Harness({ enabled }: { enabled: boolean }) {
  return <ControlZoneBanner status={useSpeedControlZones(enabled)} />;
}

function driveTo(routeMeters: number) {
  act(() => {
    useNavigationTrackingStore.getState().setNavPosition([routeMeters * LNG_PER_METER, 0]);
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  __resetControlZoneSession();
  useNavigationStore.setState({ isNavigating: false, costing: 'auto' });
  __resetSharedSpeedCameraCache();
  useTrafficStore.getState().setPreviewControlZoneLines([]);
  (getRouteCoords as jest.Mock).mockReturnValue(ROUTE);
  (overpassFetch as jest.Mock).mockResolvedValue({ elements: [CAMERA] });
  useNavigationTrackingStore.getState().setNavPosition(null);
  useSettingsStore.setState({ speedCheckZonesEnabled: true });
  useTrafficStore.getState().setControlZoneLines([]);
});

it('warns before, inside and after a control zone without revealing the camera', async () => {
  const screen = render(<Harness enabled />);

  driveTo(0);
  await waitFor(() => expect(overpassFetch).toHaveBeenCalledTimes(1));
  expect(screen.queryByText(ANY_BANNER)).toBeNull();

  driveTo(ZONE.startMeters - 600);
  expect(await screen.findByText(APPROACHING)).toBeTruthy();
  // The map ribbon gets the zone stretch, starting at the zone edge.
  const [ribbon] = useTrafficStore.getState().controlZoneLines;
  expect(projectRouteDistance(ROUTE, ribbon[0])).toBeCloseTo(ZONE.startMeters, 0);
  expect(speakInstruction).toHaveBeenCalledWith(WORDING.spokenApproach);

  driveTo(ZONE.startMeters - 300);
  expect(speakInstruction).toHaveBeenCalledTimes(1);

  driveTo(ZONE.startMeters + 100);
  expect(await screen.findByText(INSIDE)).toBeTruthy();
  // Entering announces the camera's limit (90 km/h), in the user's units.
  const limit = spokenSpeedLimit(90, useSettingsStore.getState().useMetric, WORDING);
  expect(limit).not.toBeNull();
  expect(speakInstruction).toHaveBeenLastCalledWith(WORDING.spokenEnter(limit));
  driveTo(ZONE.startMeters + 300);
  expect(speakInstruction).toHaveBeenCalledTimes(2);

  driveTo(ZONE.endMeters + 200);
  await waitFor(() => expect(screen.queryByText(ANY_BANNER)).toBeNull());
  expect(speakInstruction).toHaveBeenLastCalledWith(WORDING.spokenExit);
  driveTo(ZONE.endMeters + 400);
  expect(speakInstruction).toHaveBeenCalledTimes(3);
  expect(useTrafficStore.getState().controlZoneLines).toEqual([]);

  // One request for the whole trip; the camera position is never rendered.
  expect(overpassFetch).toHaveBeenCalledTimes(1);
  expect(JSON.stringify(screen.toJSON())).not.toContain('0.1');
});

it('stays silent and makes no request when disabled', async () => {
  const screen = render(<Harness enabled={false} />);
  driveTo(ZONE.startMeters - 600);
  await act(async () => {});
  expect(overpassFetch).not.toHaveBeenCalled();
  expect(screen.queryByText(ANY_BANNER)).toBeNull();
});

it('shows nothing when Overpass is unavailable', async () => {
  (overpassFetch as jest.Mock).mockRejectedValue(new Error('all mirrors down'));
  const screen = render(<Harness enabled />);
  driveTo(0);
  await waitFor(() => expect(overpassFetch).toHaveBeenCalled());
  driveTo(ZONE.startMeters + 100);
  await act(async () => {});
  expect(screen.queryByText(ANY_BANNER)).toBeNull();
});

it('stays off when the Speed check zones setting is off, and clears the ribbon when turned off', async () => {
  useSettingsStore.setState({ speedCheckZonesEnabled: false });
  const screen = render(<Harness enabled />);
  driveTo(ZONE.startMeters - 600);
  await act(async () => {});
  expect(overpassFetch).not.toHaveBeenCalled();
  expect(screen.queryByText(ANY_BANNER)).toBeNull();

  act(() => useSettingsStore.setState({ speedCheckZonesEnabled: true }));
  driveTo(ZONE.startMeters - 500);
  await waitFor(() => expect(overpassFetch).toHaveBeenCalledTimes(1));
  driveTo(ZONE.startMeters - 400);
  await waitFor(() => expect(useTrafficStore.getState().controlZoneLines).toHaveLength(1));

  act(() => useSettingsStore.setState({ speedCheckZonesEnabled: false }));
  expect(useTrafficStore.getState().controlZoneLines).toEqual([]);
  expect(screen.queryByText(ANY_BANNER)).toBeNull();
});

function PreviewHarness({ geometry }: { geometry?: string }) {
  usePreviewControlZones(geometry);
  return null;
}

describe('route preview', () => {
  const GEOMETRY = encodePolyline(ROUTE);

  it('draws every zone of the previewed route, then clears it', async () => {
    const screen = render(<PreviewHarness geometry={GEOMETRY} />);
    await waitFor(() => expect(useTrafficStore.getState().previewControlZoneLines).toHaveLength(1));
    const [line] = useTrafficStore.getState().previewControlZoneLines;
    expect(projectRouteDistance(ROUTE, line[0])).toBeCloseTo(ZONE.startMeters, -1);
    // Preview is silent: no banner state, no voice.
    expect(speakInstruction).not.toHaveBeenCalled();

    screen.rerender(<PreviewHarness geometry={undefined} />);
    expect(useTrafficStore.getState().previewControlZoneLines).toEqual([]);
  });

  it('draws nothing with the setting off', async () => {
    useSettingsStore.setState({ speedCheckZonesEnabled: false });
    render(<PreviewHarness geometry={GEOMETRY} />);
    await act(async () => {
      await Promise.resolve();
    });
    expect(overpassFetch).not.toHaveBeenCalled();
    expect(useTrafficStore.getState().previewControlZoneLines).toEqual([]);
  });

  it('lets Go reuse the cameras fetched for the preview', async () => {
    render(<PreviewHarness geometry={GEOMETRY} />);
    await waitFor(() => expect(useTrafficStore.getState().previewControlZoneLines).toHaveLength(1));
    expect(overpassFetch).toHaveBeenCalledTimes(1);

    const screen = render(<Harness enabled />);
    // First fix builds the zones (from cache, no request); the next one warns.
    driveTo(0);
    await act(async () => {
      await Promise.resolve();
    });
    driveTo(ZONE.startMeters - 600);
    expect(await screen.findByText(APPROACHING)).toBeTruthy();
    expect(overpassFetch).toHaveBeenCalledTimes(1);
  });

  it('starts the trip with the zones even when Go is pressed mid-fetch', async () => {
    let release: (value: unknown) => void = () => undefined;
    (overpassFetch as jest.Mock).mockImplementation(
      () => new Promise((resolve) => (release = resolve)),
    );
    render(<PreviewHarness geometry={GEOMETRY} />);
    const screen = render(<Harness enabled />);
    driveTo(0);
    // The preview's request is in flight when Go is pressed.
    await waitFor(() => expect(overpassFetch).toHaveBeenCalledTimes(1));
    await act(async () => {
      release({ elements: [CAMERA] });
    });
    await waitFor(() => expect(useTrafficStore.getState().previewControlZoneLines).toHaveLength(1));
    driveTo(ZONE.startMeters - 600);
    expect(await screen.findByText(APPROACHING)).toBeTruthy();
    expect(useTrafficStore.getState().controlZoneLines).toHaveLength(1);
    expect(overpassFetch).toHaveBeenCalledTimes(1);
  });
});

describe('failed fetch during a trip', () => {
  it('retries the stretch later instead of driving without zones', async () => {
    const now = jest.spyOn(Date, 'now').mockReturnValue(1_000_000);
    (overpassFetch as jest.Mock).mockRejectedValueOnce(new Error('cooling down'));
    const screen = render(<Harness enabled />);

    driveTo(0);
    await waitFor(() => expect(overpassFetch).toHaveBeenCalledTimes(1));
    driveTo(100);
    expect(useTrafficStore.getState().controlZoneLines).toEqual([]);

    now.mockReturnValue(1_000_000 + RETRY_UNCOVERED_MS + 1);
    driveTo(200);
    await waitFor(() => expect(overpassFetch).toHaveBeenCalledTimes(2));
    driveTo(ZONE.startMeters - 600);
    expect(await screen.findByText(APPROACHING)).toBeTruthy();
    now.mockRestore();
  });
});

it('runs without any navigation screen during a driving trip (CarPlay start)', async () => {
  initControlZoneSession();
  driveTo(0);
  expect(overpassFetch).not.toHaveBeenCalled();

  act(() => useNavigationStore.setState({ isNavigating: true, costing: 'auto' }));
  driveTo(10);
  await waitFor(() => expect(overpassFetch).toHaveBeenCalledTimes(1));
  // Zones are published for the CarPlay map without waiting for another fix.
  await waitFor(() => expect(useTrafficStore.getState().controlZoneLines).toHaveLength(1));

  driveTo(ZONE.startMeters + 100);
  expect(speakInstruction).toHaveBeenLastCalledWith(
    WORDING.spokenEnter(spokenSpeedLimit(90, useSettingsStore.getState().useMetric, WORDING)),
  );
  // CarPlay's speed badge falls back to the zone's camera limit.
  expect(controlZoneLimitMph()).toBeCloseTo(90 / 1.60934, 3);

  act(() => useNavigationStore.setState({ isNavigating: false }));
  expect(useTrafficStore.getState().controlZoneLines).toEqual([]);
});

it('stays off for a walking trip', async () => {
  initControlZoneSession();
  act(() => useNavigationStore.setState({ isNavigating: true, costing: 'pedestrian' }));
  driveTo(ZONE.startMeters - 600);
  await act(async () => {});
  expect(overpassFetch).not.toHaveBeenCalled();
});
