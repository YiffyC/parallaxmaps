jest.mock('expo-file-system/legacy', () => ({ documentDirectory: 'file:///docs/' }));
jest.mock('../../src/services/database/init', () => ({ getDatabase: jest.fn() }));
jest.mock('../../src/services/diagnostics/diagnosticsLog', () => ({ logDiagnostic: jest.fn() }));
jest.mock('../../src/services/regions/regionRepository', () => ({
  getDownloadedRegions: jest.fn(),
}));
jest.mock('../../src/services/regions/packIndices', () => ({ importPackSearchIndices: jest.fn() }));
jest.mock('../../src/services/regions/downloadService', () => ({
  downloadAndImportGeocodingBundle: jest.fn(),
}));

jest.mock('../../src/services/routing/routingGraphs', () => ({
  downloadRoutingGraphsForRegion: jest.fn(),
  regionMissingRoutingGraph: jest.fn(),
}));

import { repairInstalledPacks, type PackRepairDeps } from '../../src/services/regions/packRepair';
import type { Region } from '../../src/models/region';

const region = (id: string, geocodingUrl: string | null = null): Region =>
  ({
    id,
    name: id,
    bounds: { minLat: 0, maxLat: 1, minLng: 0, maxLng: 1 },
    geocodingUrl,
  }) as Region;

function deps(overrides: Partial<PackRepairDeps> = {}): PackRepairDeps {
  return {
    regions: async () => [],
    poiRows: async () => 0,
    addressRows: async () => 0,
    fileExists: async (path: string) => path.endsWith('search.sqlite'),
    importSearch: jest.fn(async () => 10),
    importAddresses: jest.fn(async () => undefined),
    documentDirectory: 'file:///docs/',
    mayDownload: async () => true,
    clearAddresses: jest.fn(async () => {}),
    routingMissing: async () => false,
    installRouting: jest.fn(async () => true),
    ...overrides,
  };
}

describe('repairInstalledPacks', () => {
  it('re-imports places from the search.sqlite on disk when a region has none', async () => {
    const d = deps({ regions: async () => [region('centre')] });
    const report = await repairInstalledPacks(d);
    expect(d.importSearch).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'centre' }),
      'file:///docs/regions/centre/',
    );
    expect(report.places).toEqual(['centre']);
  });

  it('leaves a healthy region alone', async () => {
    const d = deps({
      regions: async () => [region('centre', 'https://x/centre-geocoding.db')],
      poiRows: async () => 126_679,
      addressRows: async () => 191_353,
    });
    const report = await repairInstalledPacks(d);
    expect(d.importSearch).not.toHaveBeenCalled();
    expect(d.importAddresses).not.toHaveBeenCalled();
    expect(report).toEqual({ places: [], addresses: [], routing: [], deferred: [], failed: [] });
  });

  it('skips the place import when the pack file is gone', async () => {
    const d = deps({ regions: async () => [region('centre')], fileExists: async () => false });
    await repairInstalledPacks(d);
    expect(d.importSearch).not.toHaveBeenCalled();
  });

  it('downloads addresses only when the catalog published a bundle', async () => {
    let addresses = 0;
    const d = deps({
      regions: async () => [region('no-url'), region('centre', 'https://x/centre-geocoding.db')],
      poiRows: async () => 5,
      addressRows: async () => addresses,
      importAddresses: jest.fn(async () => {
        addresses = 191_353;
      }),
    });
    const report = await repairInstalledPacks(d);
    expect(d.importAddresses).toHaveBeenCalledTimes(1);
    expect(report.addresses).toEqual(['centre']);
  });

  it('records a failing region and keeps going', async () => {
    const d = deps({
      regions: async () => [region('broken'), region('ok')],
      importSearch: jest.fn(async (r: Region) => {
        if (r.id === 'broken') throw new Error('disk');
        return 3;
      }),
    });
    const report = await repairInstalledPacks(d);
    expect(report.failed).toEqual(['broken']);
    expect(report.places).toEqual(['ok']);
  });

  it('does nothing without a documents directory', async () => {
    const d = deps({ documentDirectory: null, regions: jest.fn(async () => [region('x')]) });
    expect(await repairInstalledPacks(d)).toEqual({
      places: [],
      addresses: [],
      routing: [],
      deferred: [],
      failed: [],
    });
    expect(d.regions).not.toHaveBeenCalled();
  });

  it('waits for Wi-Fi before fetching an address bundle, but still repairs places', async () => {
    const d = deps({
      regions: async () => [region('hessen', 'https://x/hessen-geocoding.db')],
      mayDownload: async () => false,
    });
    const report = await repairInstalledPacks(d);
    expect(d.importAddresses).not.toHaveBeenCalled();
    expect(report.deferred).toEqual(['hessen']);
    expect(report.places).toEqual(['hessen']);
  });

  it('clears and re-imports addresses whose import was cut short', async () => {
    const d = deps({
      regions: async () => [region('paris', 'https://x/paris-geocoding.db')],
      addressRows: jest.fn().mockResolvedValueOnce(1200).mockResolvedValue(400_000),
      fileExists: async (path: string) => path.endsWith('geocoding-data.sqlite'),
      mayDownload: async () => false, // the bundle is already on disk
    });
    const report = await repairInstalledPacks(d);
    expect(d.clearAddresses).toHaveBeenCalledWith('paris');
    expect(d.importAddresses).toHaveBeenCalled();
    expect(report.addresses).toEqual(['paris']);
  });

  it('fetches a missing routing graph once and reports it', async () => {
    const d = deps({
      regions: async () => [region('bourgogne')],
      poiRows: async () => 5,
      routingMissing: async () => true,
    });
    const report = await repairInstalledPacks(d);
    expect(d.installRouting).toHaveBeenCalledWith(expect.objectContaining({ id: 'bourgogne' }));
    expect(report.routing).toEqual(['bourgogne']);
  });

  it('leaves the routing graph alone when it is already installed', async () => {
    const d = deps({ regions: async () => [region('bourgogne')], poiRows: async () => 5 });
    const report = await repairInstalledPacks(d);
    expect(d.installRouting).not.toHaveBeenCalled();
    expect(report.routing).toEqual([]);
  });

  it('defers a missing routing graph until downloads are allowed, listed once', async () => {
    const d = deps({
      regions: async () => [region('bourgogne', 'https://x/bourgogne-geocoding.db')],
      poiRows: async () => 5,
      routingMissing: async () => true,
      mayDownload: async () => false,
    });
    const report = await repairInstalledPacks(d);
    expect(d.installRouting).not.toHaveBeenCalled();
    expect(report.deferred).toEqual(['bourgogne']);
  });

  it('does not report a graph that failed to land', async () => {
    const d = deps({
      regions: async () => [region('bourgogne')],
      poiRows: async () => 5,
      routingMissing: async () => true,
      installRouting: jest.fn(async () => false),
    });
    const report = await repairInstalledPacks(d);
    expect(report.routing).toEqual([]);
  });
});
