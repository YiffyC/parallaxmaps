import {
  countryLabel,
  geofabrikPath,
  groupCountryPacks,
} from '../../src/services/regions/countryPacks';

const G = (path: string) => `https://download.geofabrik.de/${path}-latest.osm.pbf`;

describe('geofabrikPath', () => {
  it('splits the extract path', () => {
    expect(geofabrikPath(G('europe/france/bourgogne'))).toEqual(['europe', 'france', 'bourgogne']);
    expect(geofabrikPath(G('asia/thailand'))).toEqual(['asia', 'thailand']);
  });

  it('reads the directory layout the published catalog uses', () => {
    expect(
      geofabrikPath(
        'https://download.geofabrik.de/europe/france/bourgogne/bourgogne-latest.osm.pbf',
      ),
    ).toEqual(['europe', 'france', 'bourgogne']);
  });

  it('is empty for anything else', () => {
    expect(geofabrikPath(undefined)).toEqual([]);
    expect(geofabrikPath('https://example.org/x.pbf')).toEqual([]);
  });
});

describe('groupCountryPacks', () => {
  const entries = [
    { id: 'europe-france-bourgogne', geofabrik: G('europe/france/bourgogne') },
    { id: 'europe-france-centre', geofabrik: G('europe/france/centre') },
    // City pack cut from a sub-region: already inside it, left out.
    { id: 'fr-paris', geofabrik: G('europe/france/ile-de-france') },
    { id: 'europe-france-ile-de-france', geofabrik: G('europe/france/ile-de-france') },
    // Whole-country pack: nothing to group.
    { id: 'asia-thailand', geofabrik: G('asia/thailand') },
    { id: 'europe-germany-bayern', geofabrik: G('europe/germany/bayern') },
    { id: 'us-ny-new-york', geofabrik: G('north-america/us/new-york') },
  ];

  it('groups sub-region packs by country, without city packs', () => {
    expect(groupCountryPacks(entries)).toEqual([
      {
        country: 'france',
        regionIds: [
          'europe-france-bourgogne',
          'europe-france-centre',
          'europe-france-ile-de-france',
        ],
      },
    ]);
  });

  it('honours the minimum pack count', () => {
    expect(groupCountryPacks(entries, 1).map((g) => g.country)).toEqual(['france', 'germany']);
  });

  it('handles an empty catalog', () => {
    expect(groupCountryPacks([])).toEqual([]);
  });
});

describe('countryLabel', () => {
  it('title-cases slugs', () => {
    expect(countryLabel('france')).toBe('France');
    expect(countryLabel('south-korea')).toBe('South Korea');
  });
});
