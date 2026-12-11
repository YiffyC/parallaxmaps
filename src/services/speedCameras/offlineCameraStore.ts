import * as FileSystem from 'expo-file-system/legacy';
import { haversineMetersLngLat } from '../../utils/routeSnap';
import { overpassFetch } from '../overpassClient';
import { logDiagnostic } from '../diagnostics/diagnosticsLog';
import { parseMaxspeedKmh, parseSpeedCameras, type SpeedCamera } from './controlZones';

/**
 * Speed cameras of downloaded regions, kept on the device so control zones
 * work without network. Opt-in (`speedCameraOfflineEnabled`): nothing is
 * fetched or stored until the user turns it on.
 *
 * One JSON file per region under `<documents>/speed-cameras/`. Camera
 * coordinates stay inside the speedCameras service, like the online path:
 * callers only ever get control zones.
 */

export interface RegionBounds {
  minLat: number;
  maxLat: number;
  minLng: number;
  maxLng: number;
}

export interface OfflineCameraPack {
  regionId: string;
  regionName: string;
  bounds: RegionBounds;
  /** Epoch ms of the Overpass answer. */
  fetchedAt: number;
  cameras: SpeedCamera[];
  /**
   * Country packs are fetched tile by tile; only the tiles that answered are
   * covered. Absent for a region pack, which covers its whole `bounds`.
   */
  tiles?: RegionBounds[];
}

/** What the regions screen shows for a stored pack. */
export interface OfflineCameraPackSummary {
  regionId: string;
  regionName: string;
  cameraCount: number;
  fetchedAt: number;
  sizeBytes: number;
}

export interface RegionLike {
  id: string;
  name: string;
  bounds: RegionBounds;
}

export type OverpassQueryFn = (query: string) => Promise<unknown>;

/** A whole region is one query; large regions need a longer server timeout. */
const REGION_QUERY_TIMEOUT_MS = 120_000;

const defaultQuery: OverpassQueryFn = (query) =>
  overpassFetch({ query, timeoutMs: REGION_QUERY_TIMEOUT_MS });

/**
 * Cameras of a downloaded region read from its own map pack, or null when the
 * pack predates camera indexing (it then never says "no cameras here").
 */
export type LocalCameraFn = (regionId: string) => Promise<SpeedCamera[] | null>;

/**
 * Packs built since 2026-12-09 index `highway=speed_camera` with their
 * `maxspeed` in `search.sqlite`, which the app imports into `osm_pois`. A
 * region then gets its cameras with no network at all; before that, each
 * region needed one Overpass query, and when every public mirror was down
 * (as on 2026-12-09) it simply got none.
 */
export const localPackCameras: LocalCameraFn = async (regionId) => {
  const { getDatabase } = await import('../database/init');
  const db = await getDatabase();
  const indexed = await db.getFirstAsync<{ n: number }>(
    `SELECT COUNT(*) AS n FROM local_poi_shapes
      WHERE region_id = ? AND key = 'highway' AND value = 'speed_camera'`,
    [regionId],
  );
  if (!indexed?.n) return null;
  const rows = await db.getAllAsync<{
    osm_type: string;
    osm_id: number;
    lat: number;
    lng: number;
    tags_json: string;
  }>(
    `SELECT osm_type, osm_id, lat, lng, tags_json FROM osm_pois
      WHERE region_id = ? AND primary_key = 'highway' AND subtype = 'speed_camera'`,
    [regionId],
  );
  return rows.map((row) => {
    let maxspeed: string | undefined;
    try {
      maxspeed = (JSON.parse(row.tags_json) as Record<string, string>).maxspeed;
    } catch {
      maxspeed = undefined;
    }
    return {
      id: `${row.osm_type}/${row.osm_id}`,
      lat: row.lat,
      lng: row.lng,
      maxspeedKmh: parseMaxspeedKmh(maxspeed),
    };
  });
};

/** Overpass QL for every speed camera inside a region's bounding box. */
export function buildRegionCameraQuery(bounds: RegionBounds): string {
  const f = (n: number) => n.toFixed(5);
  return (
    `[out:json][timeout:90];node["highway"="speed_camera"]` +
    `(${f(bounds.minLat)},${f(bounds.minLng)},${f(bounds.maxLat)},${f(bounds.maxLng)});out body;`
  );
}

function boundsContain(b: RegionBounds, lng: number, lat: number): boolean {
  return lat >= b.minLat && lat <= b.maxLat && lng >= b.minLng && lng <= b.maxLng;
}

/** True when the point ([lng, lat]) lies inside the area the pack covers. */
export function packCovers(pack: OfflineCameraPack, [lng, lat]: [number, number]): boolean {
  if (pack.tiles) return pack.tiles.some((tile) => boundsContain(tile, lng, lat));
  return boundsContain(pack.bounds, lng, lat);
}

/**
 * Cameras of the packs within `radiusMeters` of any sample: the same corridor
 * an online query would return. A bounding-box pass keeps this cheap on a
 * region with thousands of cameras.
 */
export function camerasNearSamples(
  packs: readonly OfflineCameraPack[],
  samples: ReadonlyArray<[number, number]>,
  radiusMeters: number,
): SpeedCamera[] {
  if (samples.length === 0) return [];
  const margin = radiusMeters / 111_320 + 0.01;
  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLng = Infinity;
  let maxLng = -Infinity;
  for (const [lng, lat] of samples) {
    minLat = Math.min(minLat, lat);
    maxLat = Math.max(maxLat, lat);
    minLng = Math.min(minLng, lng);
    maxLng = Math.max(maxLng, lng);
  }
  const lngMargin = margin / Math.max(0.2, Math.cos((((minLat + maxLat) / 2) * Math.PI) / 180));
  const found = new Map<string, SpeedCamera>();
  for (const pack of packs) {
    for (const camera of pack.cameras) {
      if (found.has(camera.id)) continue;
      if (
        camera.lat < minLat - margin ||
        camera.lat > maxLat + margin ||
        camera.lng < minLng - lngMargin ||
        camera.lng > maxLng + lngMargin
      ) {
        continue;
      }
      const near = samples.some(
        ([lng, lat]) => haversineMetersLngLat(camera.lng, camera.lat, lng, lat) <= radiusMeters,
      );
      if (near) found.set(camera.id, camera);
    }
  }
  return [...found.values()];
}

// ── File-backed store ─────────────────────────────────────────────

function storeDir(): string {
  return `${FileSystem.documentDirectory}speed-cameras/`;
}

function packPath(regionId: string): string {
  return `${storeDir()}${encodeURIComponent(regionId)}.json`;
}

function isPack(value: unknown): value is OfflineCameraPack {
  const v = value as OfflineCameraPack | null;
  return (
    !!v &&
    typeof v.regionId === 'string' &&
    typeof v.fetchedAt === 'number' &&
    Array.isArray(v.cameras) &&
    !!v.bounds &&
    typeof v.bounds.minLat === 'number'
  );
}

let packs: Map<string, OfflineCameraPack> | null = null;
let sizes = new Map<string, number>();
let loading: Promise<Map<string, OfflineCameraPack>> | null = null;

async function readAll(): Promise<Map<string, OfflineCameraPack>> {
  const result = new Map<string, OfflineCameraPack>();
  const nextSizes = new Map<string, number>();
  const dir = storeDir();
  const info = await FileSystem.getInfoAsync(dir);
  if (!info.exists) {
    sizes = nextSizes;
    return result;
  }
  for (const name of await FileSystem.readDirectoryAsync(dir)) {
    if (!name.endsWith('.json')) continue;
    try {
      const raw = await FileSystem.readAsStringAsync(`${dir}${name}`);
      const parsed: unknown = JSON.parse(raw);
      if (isPack(parsed)) {
        result.set(parsed.regionId, parsed);
        nextSizes.set(parsed.regionId, raw.length);
      }
    } catch {
      // A corrupt file is ignored; the next download overwrites it.
    }
  }
  sizes = nextSizes;
  return result;
}

/** Every stored pack, read from disk once and then served from memory. */
export async function loadOfflineCameraPacks(): Promise<OfflineCameraPack[]> {
  if (!packs) {
    loading ??= readAll().then((loaded) => {
      packs = loaded;
      loading = null;
      return loaded;
    });
    await loading;
  }
  return [...(packs ?? new Map()).values()];
}

/** Summaries for the regions screen. */
export async function listOfflineCameraPacks(): Promise<OfflineCameraPackSummary[]> {
  const all = await loadOfflineCameraPacks();
  return all.map((pack) => ({
    regionId: pack.regionId,
    regionName: pack.regionName,
    cameraCount: pack.cameras.length,
    fetchedAt: pack.fetchedAt,
    sizeBytes: sizes.get(pack.regionId) ?? 0,
  }));
}

/**
 * Fetch every camera of the region in one Overpass request and store it,
 * replacing an earlier pack. Throws when Overpass fails, so the screen can say
 * so; the previous pack, if any, is kept.
 */
export async function downloadRegionCameras(
  region: RegionLike,
  query: OverpassQueryFn = defaultQuery,
  local: LocalCameraFn = localPackCameras,
): Promise<OfflineCameraPackSummary> {
  const started = Date.now();
  let cameras: SpeedCamera[] | null = null;
  let source: 'pack' | 'overpass' = 'pack';
  try {
    cameras = await local(region.id);
  } catch (error) {
    logDiagnostic('speedCameras', 'warn', 'pack camera read failed', {
      region: region.id,
      error: error instanceof Error ? error.message : String(error),
    });
  }
  if (cameras === null) {
    source = 'overpass';
    try {
      cameras = parseSpeedCameras(await query(buildRegionCameraQuery(region.bounds)));
    } catch (error) {
      logDiagnostic('speedCameras', 'warn', 'offline pack fetch failed', {
        region: region.id,
        error: error instanceof Error ? error.message : String(error),
      });
      throw error;
    }
  }
  const pack: OfflineCameraPack = {
    regionId: region.id,
    regionName: region.name,
    bounds: region.bounds,
    fetchedAt: Date.now(),
    cameras,
  };
  const raw = JSON.stringify(pack);
  await FileSystem.makeDirectoryAsync(storeDir(), { intermediates: true });
  await FileSystem.writeAsStringAsync(packPath(region.id), raw);
  await loadOfflineCameraPacks();
  packs?.set(region.id, pack);
  sizes.set(region.id, raw.length);
  logDiagnostic('speedCameras', 'info', 'offline pack stored', {
    region: region.id,
    source,
    cameras: pack.cameras.length,
    bytes: raw.length,
  });
  if (__DEV__) {
    console.log(
      `[SpeedZones] offline pack ${region.id}: ${pack.cameras.length} cameras, ` +
        `${Math.round(raw.length / 1024)} KB, ${Date.now() - started} ms`,
    );
  }
  return {
    regionId: pack.regionId,
    regionName: pack.regionName,
    cameraCount: pack.cameras.length,
    fetchedAt: pack.fetchedAt,
    sizeBytes: raw.length,
  };
}

/** Remove one region's pack (no-op when absent). */
export async function deleteRegionCameras(regionId: string): Promise<void> {
  await FileSystem.deleteAsync(packPath(regionId), { idempotent: true });
  packs?.delete(regionId);
  sizes.delete(regionId);
}

/** Remove every stored pack. */
export async function deleteAllOfflineCameras(): Promise<void> {
  await FileSystem.deleteAsync(storeDir(), { idempotent: true });
  packs = new Map();
  sizes = new Map();
}

/**
 * Download the packs of these regions one after another (Overpass is
 * serialised anyway). Failures are counted, not thrown.
 */
export async function downloadCamerasForRegions(
  regions: readonly RegionLike[],
  query: OverpassQueryFn = defaultQuery,
): Promise<{ stored: number; failed: number }> {
  let stored = 0;
  let failed = 0;
  for (const region of regions) {
    try {
      await downloadRegionCameras(region, query);
      stored++;
    } catch {
      failed++;
    }
  }
  return { stored, failed };
}

/** Test hook: forget the in-memory copy. */
export function __resetOfflineCameraStore(): void {
  packs = null;
  sizes = new Map();
  loading = null;
}

// ── Whole-country packs ───────────────────────────────────────────

/**
 * Mainland bounding boxes of the countries offered for a whole-country
 * download. A box also holds border areas of the neighbours; their cameras
 * come with it, so coverage stays exact: everything inside the box is known.
 */
export const COUNTRY_BOUNDS: Record<string, { name: string; bounds: RegionBounds }> = {
  FR: { name: 'France', bounds: { minLat: 41.3, maxLat: 51.1, minLng: -5.2, maxLng: 9.6 } },
  BE: { name: 'Belgium', bounds: { minLat: 49.45, maxLat: 51.55, minLng: 2.5, maxLng: 6.45 } },
  CH: { name: 'Switzerland', bounds: { minLat: 45.8, maxLat: 47.85, minLng: 5.9, maxLng: 10.55 } },
  LU: { name: 'Luxembourg', bounds: { minLat: 49.4, maxLat: 50.2, minLng: 5.7, maxLng: 6.55 } },
  DE: { name: 'Germany', bounds: { minLat: 47.25, maxLat: 55.1, minLng: 5.85, maxLng: 15.05 } },
  NL: { name: 'Netherlands', bounds: { minLat: 50.75, maxLat: 53.6, minLng: 3.3, maxLng: 7.25 } },
  ES: { name: 'Spain', bounds: { minLat: 35.9, maxLat: 43.85, minLng: -9.4, maxLng: 4.35 } },
  PT: { name: 'Portugal', bounds: { minLat: 36.9, maxLat: 42.2, minLng: -9.55, maxLng: -6.15 } },
  IT: { name: 'Italy', bounds: { minLat: 36.6, maxLat: 47.1, minLng: 6.6, maxLng: 18.55 } },
  AT: { name: 'Austria', bounds: { minLat: 46.35, maxLat: 49.05, minLng: 9.5, maxLng: 17.2 } },
  GB: { name: 'United Kingdom', bounds: { minLat: 49.9, maxLat: 58.7, minLng: -8.2, maxLng: 1.8 } },
};

/** Largest tile, in degrees: about one French region, ~10 s on a mirror. */
export const COUNTRY_TILE_LAT_DEG = 2.5;
export const COUNTRY_TILE_LNG_DEG = 3.7;

/** Pack id of a country download. */
export function countryPackId(code: string): string {
  return `country-${code}`;
}

/** Split a box into a grid of tiles no larger than the given size. */
export function tileBounds(
  bounds: RegionBounds,
  maxLatDeg: number = COUNTRY_TILE_LAT_DEG,
  maxLngDeg: number = COUNTRY_TILE_LNG_DEG,
): RegionBounds[] {
  const rows = Math.max(1, Math.ceil((bounds.maxLat - bounds.minLat) / maxLatDeg - 1e-9));
  const cols = Math.max(1, Math.ceil((bounds.maxLng - bounds.minLng) / maxLngDeg - 1e-9));
  const dLat = (bounds.maxLat - bounds.minLat) / rows;
  const dLng = (bounds.maxLng - bounds.minLng) / cols;
  const tiles: RegionBounds[] = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      tiles.push({
        minLat: bounds.minLat + r * dLat,
        maxLat: r === rows - 1 ? bounds.maxLat : bounds.minLat + (r + 1) * dLat,
        minLng: bounds.minLng + c * dLng,
        maxLng: c === cols - 1 ? bounds.maxLng : bounds.minLng + (c + 1) * dLng,
      });
    }
  }
  return tiles;
}

/** Country of the device's region setting ("fr-FR" → "FR") when offered. */
/**
 * The country (of `COUNTRY_BOUNDS`) a region lies in: the smallest country box
 * holding the region's centre, since the boxes overlap at borders (France's
 * holds part of Belgium). Null when none does.
 */
export function countryForBounds(bounds: RegionBounds | null | undefined): string | null {
  if (!bounds) return null;
  const lat = (bounds.minLat + bounds.maxLat) / 2;
  const lng = (bounds.minLng + bounds.maxLng) / 2;
  let best: string | null = null;
  let bestArea = Number.POSITIVE_INFINITY;
  for (const [code, { bounds: b }] of Object.entries(COUNTRY_BOUNDS)) {
    if (lat < b.minLat || lat > b.maxLat || lng < b.minLng || lng > b.maxLng) continue;
    const area = (b.maxLat - b.minLat) * (b.maxLng - b.minLng);
    if (area < bestArea) {
      best = code;
      bestArea = area;
    }
  }
  return best;
}

/** Geofabrik country slugs (pack ids `europe-<slug>-…`) → `COUNTRY_BOUNDS` codes. */
const PACK_COUNTRY_SLUGS: Record<string, string> = {
  france: 'FR',
  belgium: 'BE',
  switzerland: 'CH',
  luxembourg: 'LU',
  germany: 'DE',
  netherlands: 'NL',
  spain: 'ES',
  portugal: 'PT',
  italy: 'IT',
  austria: 'AT',
  'great-britain': 'GB',
  'united-kingdom': 'GB',
};

/**
 * The country of a downloaded region: from its pack id when it names one
 * (`europe-germany-bayern`, `de-berlin`), else from its bounds.
 */
export function countryForRegion(region: {
  id: string;
  bounds?: RegionBounds | null;
}): string | null {
  const parts = region.id.split('-');
  if (parts[0] === 'europe') {
    for (const [slug, code] of Object.entries(PACK_COUNTRY_SLUGS)) {
      if (region.id.startsWith(`europe-${slug}`)) return code;
    }
  }
  const prefix = parts[0].toUpperCase();
  if (parts.length > 1 && prefix.length === 2 && COUNTRY_BOUNDS[prefix]) return prefix;
  return countryForBounds(region.bounds);
}

export function homeCountryCode(locale?: string): string | null {
  let tag = locale;
  if (!tag) {
    try {
      tag = Intl.DateTimeFormat().resolvedOptions().locale;
    } catch {
      return null;
    }
  }
  const region = tag.split(/[-_]/)[1]?.toUpperCase();
  return region && COUNTRY_BOUNDS[region] ? region : null;
}

export interface CountryDownloadProgress {
  done: number;
  total: number;
}

/**
 * Download every camera of a country, tile by tile. Tiles that fail keep what
 * an earlier download stored for them; the pack covers only tiles with data.
 * Throws when no tile at all could be stored.
 */
export async function downloadCountryCameras(
  code: string,
  onProgress?: (progress: CountryDownloadProgress) => void,
  query: OverpassQueryFn = defaultQuery,
): Promise<OfflineCameraPackSummary & { failedTiles: number }> {
  const country = COUNTRY_BOUNDS[code];
  if (!country) throw new Error(`No country bounds for ${code}`);
  const id = countryPackId(code);
  const previous = (await loadOfflineCameraPacks()).find((p) => p.regionId === id);
  const tiles = tileBounds(country.bounds);
  const cameras = new Map<string, SpeedCamera>();
  const covered: RegionBounds[] = [];
  let failedTiles = 0;
  let lastError: unknown = null;
  const started = Date.now();

  onProgress?.({ done: 0, total: tiles.length });
  for (let i = 0; i < tiles.length; i++) {
    const tile = tiles[i];
    try {
      const found = parseSpeedCameras(await query(buildRegionCameraQuery(tile)));
      for (const camera of found) cameras.set(camera.id, camera);
      covered.push(tile);
    } catch (error) {
      failedTiles++;
      lastError = error;
      // Keep what the previous download knew about this tile.
      const old = previous?.tiles?.find(
        (t) => t.minLat === tile.minLat && t.minLng === tile.minLng,
      );
      if (previous && old) {
        for (const camera of previous.cameras) {
          if (boundsContain(old, camera.lng, camera.lat)) cameras.set(camera.id, camera);
        }
        covered.push(old);
      }
    }
    onProgress?.({ done: i + 1, total: tiles.length });
  }

  if (covered.length === 0) {
    logDiagnostic('speedCameras', 'warn', 'country pack failed', { country: code });
    throw lastError instanceof Error ? lastError : new Error('Country download failed');
  }

  const pack: OfflineCameraPack = {
    regionId: id,
    regionName: country.name,
    bounds: country.bounds,
    fetchedAt: Date.now(),
    cameras: [...cameras.values()],
    tiles: covered,
  };
  const raw = JSON.stringify(pack);
  await FileSystem.makeDirectoryAsync(storeDir(), { intermediates: true });
  await FileSystem.writeAsStringAsync(packPath(id), raw);
  packs?.set(id, pack);
  sizes.set(id, raw.length);
  logDiagnostic('speedCameras', 'info', 'country pack stored', {
    country: code,
    cameras: pack.cameras.length,
    failedTiles,
    bytes: raw.length,
  });
  if (__DEV__) {
    console.log(
      `[SpeedZones] country pack ${code}: ${pack.cameras.length} cameras, ` +
        `${tiles.length - failedTiles}/${tiles.length} tiles, ${Math.round(raw.length / 1024)} KB, ` +
        `${Date.now() - started} ms`,
    );
  }
  return {
    regionId: id,
    regionName: country.name,
    cameraCount: pack.cameras.length,
    fetchedAt: pack.fetchedAt,
    sizeBytes: raw.length,
    failedTiles,
  };
}
