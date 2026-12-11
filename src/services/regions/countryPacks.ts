/**
 * Whole-country downloads.
 *
 * Packs are cut along Geofabrik's extracts. A country Geofabrik splits into
 * sub-regions (France: 27, Germany: by Land) has one pack per sub-region, with
 * an id that is the extract path joined by dashes
 * (`europe/france/bourgogne` → `europe-france-bourgogne`). Those are grouped
 * here so the user can take the whole country in one tap. City packs
 * (`fr-paris`) are cut from the same extracts but only cover part of one, so
 * they are left out: the sub-region already holds them.
 */

export interface CountryPackGroup {
  /** Geofabrik country slug (`france`, `germany`). */
  country: string;
  /** Sub-region pack ids, in catalog order. */
  regionIds: string[];
}

/**
 * Extract path of a Geofabrik URL, in both layouts the catalog uses:
 * `…/europe/france/bourgogne-latest.osm.pbf` and
 * `…/europe/france/bourgogne/bourgogne-latest.osm.pbf` → `['europe','france','bourgogne']`.
 */
export function geofabrikPath(url: string | undefined | null): string[] {
  if (!url) return [];
  const match = /download\.geofabrik\.de\/(.+\.osm\.pbf)$/.exec(url);
  if (!match) return [];
  const parts = match[1].split('/').filter(Boolean);
  const stem = parts.pop()!.replace(/(?:-latest)?\.osm\.pbf$/, '');
  if (parts[parts.length - 1] !== stem) parts.push(stem);
  return parts;
}

export function groupCountryPacks(
  entries: ReadonlyArray<{ id: string; geofabrik?: string | null }>,
  minPacks: number = 2,
): CountryPackGroup[] {
  const byCountry = new Map<string, string[]>();
  for (const entry of entries) {
    const path = geofabrikPath(entry.geofabrik);
    if (path.length < 3 || entry.id !== path.join('-')) continue;
    const country = path[path.length - 2];
    const ids = byCountry.get(country) ?? [];
    ids.push(entry.id);
    byCountry.set(country, ids);
  }
  return [...byCountry.entries()]
    .filter(([, ids]) => ids.length >= minPacks)
    .map(([country, regionIds]) => ({ country, regionIds }));
}

/** `south-korea` → `South Korea` (the English name, translated by `t`). */
export function countryLabel(slug: string): string {
  return slug
    .split('-')
    .map((word) => (word ? word[0].toUpperCase() + word.slice(1) : word))
    .join(' ');
}
