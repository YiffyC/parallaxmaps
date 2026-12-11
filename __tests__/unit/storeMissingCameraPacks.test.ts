jest.mock('../../src/services/regions/regionRepository', () => ({
  getDownloadedRegions: jest.fn(),
}));
jest.mock('../../src/stores/settingsStore', () => ({
  useSettingsStore: { getState: () => ({ speedCameraOfflineEnabled: true }) },
}));
jest.mock('../../src/services/speedCameras/offlineCameraStore', () => ({
  ...jest.requireActual('../../src/services/speedCameras/offlineCameraStore'),
  downloadRegionCameras: jest.fn(),
  loadOfflineCameraPacks: jest.fn(),
}));

import { storeMissingCameraPacks } from '../../src/services/speedCameras/offlineCameraSync';
import type {
  OfflineCameraPack,
  RegionLike,
} from '../../src/services/speedCameras/offlineCameraStore';

const centre: RegionLike = {
  id: 'europe-france-centre',
  name: 'Centre',
  bounds: { minLat: 46.34, maxLat: 48.95, minLng: 0.05, maxLng: 3.13 },
};
const paris: RegionLike = {
  id: 'fr-paris',
  name: 'Paris',
  bounds: { minLat: 48.6, maxLat: 49.1, minLng: 2.0, maxLng: 2.7 },
};
const packOf = (region: RegionLike): OfflineCameraPack => ({
  regionId: region.id,
  regionName: region.name,
  bounds: region.bounds,
  fetchedAt: 0,
  cameras: [],
});

describe('storeMissingCameraPacks', () => {
  it('fetches the pack of a downloaded region that has none', async () => {
    const download = jest.fn(async () => undefined);
    const stored = await storeMissingCameraPacks({
      enabled: () => true,
      regions: async () => [centre, paris],
      packs: async () => [packOf(paris)],
      download,
    });
    expect(download).toHaveBeenCalledTimes(1);
    expect(download).toHaveBeenCalledWith(centre);
    expect(stored).toEqual(['europe-france-centre']);
  });

  it('skips a region already inside a stored country pack', async () => {
    const france: OfflineCameraPack = {
      ...packOf(centre),
      regionId: 'country-fr',
      bounds: { minLat: 41, maxLat: 51.5, minLng: -5.5, maxLng: 9.6 },
    };
    const download = jest.fn(async () => undefined);
    await storeMissingCameraPacks({
      enabled: () => true,
      regions: async () => [centre],
      packs: async () => [france],
      download,
    });
    expect(download).not.toHaveBeenCalled();
  });

  it('keeps going when one fetch fails', async () => {
    const download = jest.fn(async (region: RegionLike) => {
      if (region.id === 'fr-paris') throw new Error('Overpass unavailable');
    });
    const stored = await storeMissingCameraPacks({
      enabled: () => true,
      regions: async () => [paris, centre],
      packs: async () => [],
      download,
    });
    expect(stored).toEqual(['europe-france-centre']);
  });

  it('does nothing when offline storage is off', async () => {
    const regions = jest.fn(async () => [centre]);
    expect(await storeMissingCameraPacks({ enabled: () => false, regions })).toEqual([]);
    expect(regions).not.toHaveBeenCalled();
  });
});
