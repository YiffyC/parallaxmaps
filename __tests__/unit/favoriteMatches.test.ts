import { favoriteMatches, pinFavoritesFirst } from '../../src/services/search/favoriteMatches';
import type { FavoriteLocation } from '../../src/services/favorites/favoritesService';
import type { UnifiedSearchResult } from '../../src/services/search/unifiedSearch';

const entry = (text: string, lat: number, lng: number, city = 'Nevers') => ({
  id: 1,
  text,
  type: 'street' as never,
  housenumber: null,
  street: text,
  city,
  state: null,
  postcode: '58000',
  country: 'FR',
  lat,
  lng,
});
const FAVS: FavoriteLocation[] = [
  { id: 'h', kind: 'home', label: 'Domicile', entry: entry('Rue des Écoles', 46.99, 3.16) },
  { id: 'w', kind: 'work', label: 'Bureau Polaris', entry: entry('Avenue Colbert', 47.0, 3.15) },
  { id: 'p', kind: 'pin', label: 'Boulangerie Dupont', entry: entry('Place Carnot', 46.98, 3.14) },
];
const result = (name: string, lat: number, lng: number): UnifiedSearchResult => ({
  name,
  subtitle: '',
  lat,
  lng,
  type: 'poi',
  score: 50,
  distanceKm: 1,
});

describe('favoriteMatches', () => {
  it('matches label and address word prefixes, accents ignored', () => {
    expect(favoriteMatches('boul', FAVS).map((r) => r.name)).toEqual(['Boulangerie Dupont']);
    expect(favoriteMatches('ecoles', FAVS).map((r) => r.name)).toEqual(['Domicile']);
    expect(favoriteMatches('bureau col', FAVS).map((r) => r.name)).toEqual(['Bureau Polaris']);
  });

  it('finds Home and Work by their generic names', () => {
    expect(favoriteMatches('maison', FAVS).map((r) => r.name)).toEqual(['Domicile']);
    expect(favoriteMatches('travail', FAVS).map((r) => r.name)).toEqual(['Bureau Polaris']);
  });

  it('ignores too-short and non-matching queries', () => {
    expect(favoriteMatches('b', FAVS)).toEqual([]);
    expect(favoriteMatches('pizzeria', FAVS)).toEqual([]);
    expect(favoriteMatches('boul', [])).toEqual([]);
  });

  it('measures the distance from the reference point', () => {
    const [home] = favoriteMatches('maison', FAVS, { lat: 46.99, lng: 3.16 });
    expect(home.distanceKm).toBeCloseTo(0, 3);
    expect(home.score).toBe(100);
  });
});

describe('pinFavoritesFirst', () => {
  it('puts favorites first and drops results at the same spot', () => {
    const pinned = favoriteMatches('boul', FAVS);
    const merged = pinFavoritesFirst(
      [
        result('Boulangerie Dupont (OSM)', 46.98001, 3.14001),
        result('Boulangerie Paul', 46.9, 3.1),
      ],
      pinned,
    );
    expect(merged.map((r) => r.name)).toEqual(['Boulangerie Dupont', 'Boulangerie Paul']);
  });

  it('returns the results unchanged without favorites', () => {
    const results = [result('A', 0, 0)];
    expect(pinFavoritesFirst(results, [])).toBe(results);
  });
});
