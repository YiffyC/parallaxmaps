/**
 * The route preview offers the packs a trip crosses, queues them in route
 * order, and stays quiet after "Not now" for that destination.
 */
jest.mock('react-native-mmkv', () => ({
  MMKV: jest.fn().mockImplementation(() => ({
    getString: jest.fn(),
    getNumber: jest.fn(),
    set: jest.fn(),
    delete: jest.fn(),
  })),
}));
jest.mock('../../src/services/diagnostics/diagnosticsLog', () => ({ logDiagnostic: jest.fn() }));
jest.mock('../../src/services/regions/regionRepository', () => ({ getAllRegions: jest.fn() }));
jest.mock('../../src/services/regions/downloadManager', () => ({
  queueRegionDownloads: jest.fn(),
}));

import React from 'react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { ThemeProvider } from '../../src/contexts/ThemeContext';
import {
  RouteRegionOffer,
  __resetRouteRegionOfferForTests,
} from '../../src/components/regions/RouteRegionOffer';
import { useNavigationStore } from '../../src/stores/navigationStore';
import { getAllRegions } from '../../src/services/regions/regionRepository';
import { queueRegionDownloads } from '../../src/services/regions/downloadManager';
import { encodePolyline } from '../../src/utils/polyline';
import type { Region } from '../../src/models/region';
import type { ValhallaRoute } from '../../src/models/route';

const catalog = JSON.parse(readFileSync(resolve(__dirname, '../../scripts/regions.json'), 'utf8'))
  .include as Array<{
  id: string;
  name: string;
  bounds: Region['bounds'];
  tilesSizeBytes?: number;
}>;

const regions: Region[] = catalog.map((row) => ({
  id: row.id,
  name: row.name,
  bounds: row.bounds,
  version: '1',
  downloadStatus: row.id === 'europe-france-bourgogne' ? 'complete' : 'none',
  tilesSizeBytes: row.tilesSizeBytes ?? 50_000_000,
  routingSizeBytes: null,
  geocodingSizeBytes: null,
  downloadedAt: null,
  lastUpdated: null,
  driveKey: null,
  geocodingUrl: null,
  placesUrl: null,
  placesSizeBytes: null,
  tileVersion: null,
}));

const NEVERS_STRASBOURG: [number, number][] = [
  [3.159, 46.99],
  [5.041, 47.322],
  [6.024, 47.238],
  [7.338, 47.75],
  [7.752, 48.573],
];

function preview(destination = { lat: 48.573, lng: 7.752 }) {
  const route = {
    geometry: encodePolyline(NEVERS_STRASBOURG),
    legs: [],
    summary: { distanceMeters: 1, durationSeconds: 1, hasToll: false, hasFerry: false },
    boundingBox: [0, 0, 0, 0],
  } as unknown as ValhallaRoute;
  act(() => {
    useNavigationStore
      .getState()
      .setRoutePreview(route, [], destination as never, 'auto' as never, []);
  });
}

function renderOffer() {
  return render(
    <ThemeProvider>
      <RouteRegionOffer />
    </ThemeProvider>,
  );
}

beforeEach(() => {
  __resetRouteRegionOfferForTests();
  (getAllRegions as jest.Mock).mockResolvedValue(regions);
  (queueRegionDownloads as jest.Mock).mockClear();
});

describe('RouteRegionOffer', () => {
  it('names the missing packs the route crosses, skipping the downloaded one', async () => {
    preview();
    const { findByTestId, getByText } = renderOffer();
    await findByTestId('route-region-offer');
    expect(getByText(/Franche.Comt/)).toBeTruthy();
    expect(getByText(/Alsace/)).toBeTruthy();
    expect(() => getByText(/Bourgogne/)).toThrow();
    expect(() => getByText(/Lorraine/)).toThrow();
  });

  it('queues the packs in route order on Download', async () => {
    preview();
    const { findByTestId } = renderOffer();
    fireEvent.press(await findByTestId('route-region-offer-download'));
    const queued = (queueRegionDownloads as jest.Mock).mock.calls[0][0] as Region[];
    expect(queued.map((r) => r.id)).toEqual([
      'europe-france-franche-comte',
      'europe-france-alsace',
    ]);
  });

  it('stays hidden for that destination after "Not now"', async () => {
    preview();
    const first = renderOffer();
    fireEvent.press(await first.findByTestId('route-region-offer-decline'));
    expect(first.queryByTestId('route-region-offer')).toBeNull();
    first.unmount();

    const second = renderOffer();
    await waitFor(() => expect(getAllRegions).toHaveBeenCalled());
    await act(async () => {});
    expect(second.queryByTestId('route-region-offer')).toBeNull();
  });

  it('shows nothing when the route is covered', async () => {
    (getAllRegions as jest.Mock).mockResolvedValue(
      regions.map((r) => ({ ...r, downloadStatus: 'complete' })),
    );
    preview({ lat: 1, lng: 1 });
    const view = renderOffer();
    await act(async () => {});
    expect(view.queryByTestId('route-region-offer')).toBeNull();
  });
});
