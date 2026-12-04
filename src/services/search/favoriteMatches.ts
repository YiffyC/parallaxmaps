import type { FavoriteLocation } from '../favorites/favoritesService';
import type { UnifiedSearchResult } from './unifiedSearch';

/** Words that find Home / Work whatever their label (FR + EN). */
const KIND_WORDS: Record<string, string[]> = {
  home: ['maison', 'domicile', 'chez moi', 'home'],
  work: ['travail', 'bureau', 'work', 'office'],
};

function normalize(text: string): string {
  return text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
}

function address(fav: FavoriteLocation): string {
  const e = fav.entry;
  const street = [e.housenumber, e.street].filter(Boolean).join(' ');
  return [street || e.text, e.postcode, e.city].filter(Boolean).join(', ');
}

function distanceKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const rad = Math.PI / 180;
  const dLat = (lat2 - lat1) * rad;
  const dLng = (lng2 - lng1) * rad;
  const a =
    Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLng / 2) ** 2;
  return 12_742 * Math.asin(Math.min(1, Math.sqrt(a)));
}

/**
 * Favorites (Home, Work, pins) matching `query`, as search results to show
 * above everything else: every query word must start a word of the label or
 * address, and "maison" / "travail" (and English) find Home / Work.
 */
export function favoriteMatches(
  query: string,
  favorites: ReadonlyArray<FavoriteLocation>,
  reference?: { lat: number; lng: number },
): UnifiedSearchResult[] {
  const q = normalize(query);
  if (q.length < 2) return [];
  const tokens = q.split(/\s+/).filter(Boolean);
  const results: UnifiedSearchResult[] = [];
  for (const fav of favorites) {
    const haystack = normalize(`${fav.label} ${fav.entry.text} ${address(fav)}`);
    const words = haystack.split(/[^a-z0-9]+/).filter(Boolean);
    const byText = tokens.every((token) => words.some((word) => word.startsWith(token)));
    const byKind = (KIND_WORDS[fav.kind] ?? []).some((word) => word.startsWith(q));
    if (!byText && !byKind) continue;
    const { lat, lng } = fav.entry;
    results.push({
      name: fav.label,
      subtitle: address(fav),
      lat,
      lng,
      type: 'address',
      score: 100,
      distanceKm: reference ? distanceKm(reference.lat, reference.lng, lat, lng) : 0,
      city: fav.entry.city ?? undefined,
    });
  }
  return results;
}

/**
 * `pinned` first, then `results` without the entries that duplicate a pinned
 * place (same spot within ~50 m).
 */
export function pinFavoritesFirst(
  results: ReadonlyArray<UnifiedSearchResult>,
  pinned: ReadonlyArray<UnifiedSearchResult>,
): UnifiedSearchResult[] {
  if (pinned.length === 0) return results as UnifiedSearchResult[];
  const rest = results.filter(
    (r) => !pinned.some((p) => distanceKm(p.lat, p.lng, r.lat, r.lng) < 0.05),
  );
  return [...pinned, ...rest];
}
