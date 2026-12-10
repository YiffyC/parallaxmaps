jest.mock('../../src/services/storage/mmkv', () => ({ storage: { getString: jest.fn() } }));
jest.mock('../../src/services/regions/connectivityService', () => ({ isOnline: () => true }));
jest.mock('../../src/services/regions/regionRepository', () => ({}));
jest.mock('../../src/services/regions/regionManifestResolver', () => ({}));
jest.mock('../../src/services/diagnostics/diagnosticsLog', () => ({ logDiagnostic: jest.fn() }));

import { catalogGeocodingUrl } from '../../src/services/regions/catalogService';

const BASE = 'https://github.com/YiffyC/parallaxmaps/releases/download/map-data-2026-12-b';

describe('catalogGeocodingUrl', () => {
  it('keeps a URL the catalog names', () => {
    expect(catalogGeocodingUrl({ geocodingUrl: `${BASE}/x-geocoding.db` })).toBe(
      `${BASE}/x-geocoding.db`,
    );
  });

  it('derives the bundle beside the search index for catalogs that never named it', () => {
    expect(
      catalogGeocodingUrl({ searchIndexUrl: `${BASE}/europe-france-centre-search.sqlite` }),
    ).toBe(`${BASE}/europe-france-centre-geocoding.db`);
  });

  it('falls back to the search asset of the manifest', () => {
    expect(
      catalogGeocodingUrl({
        assets: [{ name: 'search.sqlite', url: `${BASE}/fr-paris-search.sqlite` }],
      }),
    ).toBe(`${BASE}/fr-paris-geocoding.db`);
  });

  it('returns null when there is nothing to derive from', () => {
    expect(catalogGeocodingUrl({})).toBeNull();
    expect(catalogGeocodingUrl({ searchIndexUrl: 'https://x/odd-name.bin' })).toBeNull();
  });
});
