/**
 * Region catalog service.
 *
 * Fetches the master region catalog from CDN and seeds the local regions table.
 * Caches the catalog JSON in MMKV for instant offline access on subsequent launches.
 */

import { storage } from '../storage/mmkv';
import { isOnline } from './connectivityService';
import { upsertRegion, getAllRegions, sameStoredRegion } from './regionRepository';
import { setRemoteRegionManifests } from './regionManifestResolver';
import { REGION_CATALOG_URL } from '../../constants/config';
import { logDiagnostic } from '../diagnostics/diagnosticsLog';
import type { RegionManifest } from './regionManifest';
import type { Region, RegionAsset, RegionDownloadStatus } from '../../models/region';
import { groupCountryPacks, type CountryPackGroup } from './countryPacks';

const MMKV_CATALOG_KEY = 'region_catalog_v1';

interface CatalogManifest {
  version: string;
  updated_at: string;
  regions: CatalogEntry[];
  /** Verified remote region-pack manifests, merged over the bundled set. */
  manifests?: RegionManifest[];
  /** Release tag the asset URLs were stamped from, when published. */
  assetTag?: string;
  /**
   * Origins serving `<base>/<assetTag>/<assetName>` — the pack CDN, as a list.
   * GitHub Releases is first; Cloudflare R2, Backblaze B2 and the Internet
   * Archive follow. The downloader rotates between them and verifies each
   * transfer against the catalog's checksum.
   */
  assetBaseUrls?: string[];
}

interface CatalogEntry {
  id: string;
  name: string;
  /** Geofabrik extract the pack was cut from (groups packs by country). */
  geofabrik?: string;
  version: string;
  bounds: { minLat: number; maxLat: number; minLng: number; maxLng: number };
  geocodingUrl?: string;
  geocodingSizeBytes?: number;
  placesUrl?: string;
  placesSizeBytes?: number;
  /** Optional on-device POI index asset (see Region.searchIndexUrl). */
  searchIndexUrl?: string;
  searchIndexSizeBytes?: number;
  /** Optional on-device transit index asset (see Region.transitIndexUrl). */
  transitIndexUrl?: string;
  transitIndexSizeBytes?: number;
  /**
   * Per-asset pack manifest stamped by `scripts/update-region-asset-urls.mjs`.
   *
   * Load-bearing: `downloadRegion` picks the pack path over the capped
   * per-tile path from these, and auto-download needs their sizes. Dropping
   * them here silently sends every download to OpenFreeMap tiles.
   */
  assets?: RegionAsset[];
  /** Optional per-entry signed manifest with the region's canonical drive key. */
  manifest?: RegionManifest;
}

/**
 * Hosts that only ever appear in examples and documentation.
 *
 * A build that ships one of these cannot fetch a catalog, and it fails quietly
 * (the fetch is best-effort), which is exactly the sort of thing that reaches
 * users. Detect it explicitly instead.
 */
const PLACEHOLDER_HOSTS = ['example.com', 'example.net', 'example.org'];

/** True when a URL points at a documented placeholder (or is unusable). */
export function isPlaceholderUrl(url: string | null | undefined): boolean {
  if (!url) return true;
  try {
    const { hostname } = new URL(url);
    return PLACEHOLDER_HOSTS.some((host) => hostname === host || hostname.endsWith(`.${host}`));
  } catch {
    return true;
  }
}

/**
 * True when a real catalog origin is configured.
 *
 * Polaris hosts no CDN, so this is whatever community/third-party origin serves
 * the packs — but it must not be a placeholder.
 */
export function isRegionCatalogConfigured(url: string = REGION_CATALOG_URL): boolean {
  return !isPlaceholderUrl(url);
}

/**
 * Fetch the region catalog from CDN and seed local DB.
 *
 * - Seeds immediately from MMKV cache (so UI is instant on subsequent launches).
 * - Then fetches fresh catalog from network and updates MMKV + DB.
 * - Only creates region rows for regions that are NOT already downloaded (complete).
 */
/** The seed in progress, shared by concurrent callers. */
let seedInFlight: Promise<void> | null = null;
/** The cached catalog was already applied in this session. */
let cachedSeedDone = false;

/** Test hook: forget the session state above. */
export function resetCatalogSeedState(): void {
  seedInFlight = null;
  cachedSeedDone = false;
}

/**
 * Seed the regions table from the cached catalog, then from a fresh fetch.
 *
 * Four callers (launch, the region gate, the auto-download coordinator, the
 * regions screen) start this within seconds of each other. Each run used to
 * walk all 355 catalog regions twice, and on a device up to eight runs
 * overlapped at launch. Concurrent calls now share one run, and the cached
 * catalog is applied once per session.
 */
export function fetchAndSeedCatalog(): Promise<void> {
  seedInFlight ??= runCatalogSeed().finally(() => {
    seedInFlight = null;
  });
  return seedInFlight;
}

async function runCatalogSeed(): Promise<void> {
  // 1. Seed from MMKV cache first (instant, offline-safe)
  const cached = cachedSeedDone ? undefined : storage.getString(MMKV_CATALOG_KEY);
  cachedSeedDone = true;
  if (cached) {
    try {
      const manifest: CatalogManifest = JSON.parse(cached);
      await seedFromManifest(manifest);
    } catch {
      // Corrupted cache — ignore
    }
  }

  // 2. If online, fetch fresh catalog
  if (!isOnline()) return;

  if (!isRegionCatalogConfigured()) {
    // A cached catalog still works; a placeholder origin can never be fetched.
    logDiagnostic('regions', 'warn', 'region catalog origin is a placeholder', {
      url: REGION_CATALOG_URL,
    });
    return;
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10_000);

    const res = await fetch(REGION_CATALOG_URL, {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    clearTimeout(timer);

    if (!res.ok) {
      // A 404 here means no pack release is published at this origin, so every
      // install falls back to live third-party tiles — exactly the load profile
      // the region packs exist to remove. Say so instead of failing quietly.
      logDiagnostic('regions', 'warn', `region catalog fetch failed: HTTP ${res.status}`, {
        url: REGION_CATALOG_URL,
        hint:
          res.status === 404
            ? 'no region-pack release published at this origin; running on live tiles'
            : undefined,
      });
      return;
    }

    const raw = await res.text();
    const manifest: CatalogManifest = JSON.parse(raw);

    // Cache the raw JSON in MMKV
    storage.set(MMKV_CATALOG_KEY, raw);

    await seedFromManifest(manifest);
  } catch {
    // Network error — silently use cached version
  }
}

/**
 * Returns array of region IDs from the cached MMKV manifest.
 */
export function getCatalogIds(): string[] {
  const cached = storage.getString(MMKV_CATALOG_KEY);
  if (!cached) return [];
  try {
    const manifest: CatalogManifest = JSON.parse(cached);
    return manifest.regions.map((r) => r.id);
  } catch {
    return [];
  }
}

type Bounds = CatalogEntry['bounds'];
let boundsCache: { raw: string; byId: Map<string, Bounds>; countries: CountryPackGroup[] } | null =
  null;

/**
 * A region's bounds in the cached catalog, or null. A region is no longer
 * re-seeded once downloaded, so its database row keeps the bounds of the day it
 * was installed; a later catalog that corrects them (Bourgogne once missed its
 * western edge, Nevers included) is only visible here.
 */
export function getCatalogRegionBounds(id: string): Bounds | null {
  const raw = storage.getString(MMKV_CATALOG_KEY);
  if (!raw) return null;
  if (boundsCache?.raw !== raw) {
    readCatalogCache(raw);
  }
  return boundsCache?.byId.get(id) ?? null;
}

function readCatalogCache(raw: string): void {
  const byId = new Map<string, Bounds>();
  let countries: CountryPackGroup[] = [];
  try {
    const manifest: CatalogManifest = JSON.parse(raw);
    const entries = (manifest.regions ?? []).filter((entry) => entry?.id);
    for (const entry of entries) if (entry.bounds) byId.set(entry.id, entry.bounds);
    countries = groupCountryPacks(entries);
  } catch {
    // Corrupted cache: nothing.
  }
  boundsCache = { raw, byId, countries };
}

/** Countries whose sub-region packs can be downloaded together (cached catalog). */
export function getCatalogCountryGroups(): CountryPackGroup[] {
  const raw = storage.getString(MMKV_CATALOG_KEY);
  if (!raw) return [];
  if (boundsCache?.raw !== raw) readCatalogCache(raw);
  return boundsCache?.countries ?? [];
}

export interface CatalogAssetOrigins {
  /** Release tag the catalog's asset URLs were stamped from (null when absent). */
  tag: string | null;
  /** Base URLs serving `<base>/<tag>/<assetName>`, primary first. */
  baseUrls: string[];
}

/**
 * Multi-origin publication metadata from the cached catalog.
 *
 * Lets the routing-graph downloader resolve a tarball against every mirror
 * (GitHub, R2, B2, Internet Archive) instead of hard-coding the GitHub
 * Releases path, and without a GitHub API round trip for the current tag.
 */
export function getCatalogAssetOrigins(): CatalogAssetOrigins {
  const cached = storage.getString(MMKV_CATALOG_KEY);
  if (!cached) return { tag: null, baseUrls: [] };
  try {
    const manifest = JSON.parse(cached) as CatalogManifest;
    const baseUrls = (manifest.assetBaseUrls ?? [])
      .filter((url): url is string => typeof url === 'string' && url.trim().length > 0)
      .map((url) => url.trim().replace(/\/+$/, ''));
    return { tag: manifest.assetTag ?? null, baseUrls };
  } catch {
    return { tag: null, baseUrls: [] };
  }
}

/**
 * A `downloading` row with no live download is debris from a killed session.
 *
 * `downloadManager` owns the only AbortControllers, and they do not survive a
 * JS reload. So any row still marked `downloading` when the catalog seeds is
 * orphaned by definition at that point — the download it described is gone.
 */
function orphanedDownloading(existing: Region | null): boolean {
  return existing?.downloadStatus === 'downloading';
}

/**
 * Where a region's address bundle lives.
 *
 * Catalogs published before 2026-12-09 never named it, although every pack
 * release carries it beside the search index as `<region>-geocoding.db`.
 * Without a URL the app skipped the bundle, so a downloaded region had no
 * offline address search at all. Derive it from the search index then.
 */
export function catalogGeocodingUrl(entry: {
  geocodingUrl?: string | null;
  searchIndexUrl?: string | null;
  assets?: RegionAsset[];
}): string | null {
  if (entry.geocodingUrl) return entry.geocodingUrl;
  const search =
    entry.searchIndexUrl ?? entry.assets?.find((asset) => asset.name === 'search.sqlite')?.url;
  if (!search || !/-search\.sqlite$/.test(search)) return null;
  return search.replace(/-search\.sqlite$/, '-geocoding.db');
}

/** Copy the catalog-owned URLs onto an installed region, nothing else. */
async function refreshInstalledRegionUrls(
  existing: Region,
  entry: CatalogManifest['regions'][number],
): Promise<boolean> {
  const geocodingUrl = catalogGeocodingUrl(entry) ?? existing.geocodingUrl;
  const searchIndexUrl = entry.searchIndexUrl ?? existing.searchIndexUrl;
  const assets = entry.assets ?? existing.assets;
  const next = { ...existing, geocodingUrl, searchIndexUrl, assets };
  // `searchIndexUrl` is not a stored column: comparing it re-wrote every
  // installed region on every launch.
  if (sameStoredRegion(existing, next)) return false;
  try {
    await upsertRegion(next);
    return true;
  } catch (error) {
    logDiagnostic('regions', 'warn', 'failed to refresh installed region urls', {
      id: existing.id,
      message: error instanceof Error ? error.message : String(error),
    });
    return false;
  }
}

async function seedFromManifest(manifest: CatalogManifest): Promise<void> {
  // Feed any signed manifests into the resolver (verified lazily on merge; the
  // bundled manifest always wins). Root-level entries plus per-region ones.
  const remoteManifests: RegionManifest[] = [
    ...(manifest.manifests ?? []),
    ...manifest.regions
      .map((entry) => entry.manifest)
      .filter((m): m is RegionManifest => m != null),
  ];
  setRemoteRegionManifests(remoteManifests);

  // One read for every row, then writes only for rows that changed. The old
  // loop made a SELECT and an INSERT OR REPLACE per catalog region (355 on a
  // real device, twice per launch), and those queued ahead of route and search
  // reads on the shared connection.
  const startedAt = Date.now();
  let written = 0;
  const existingById = new Map<string, Region>();
  try {
    for (const row of await getAllRegions()) existingById.set(row.id, row);
  } catch {
    // Table unavailable: every entry seeds as new, as before.
  }

  for (const entry of manifest.regions) {
    // Only seed if the region is not already fully downloaded
    const existing = existingById.get(entry.id) ?? null;
    if (existing?.downloadStatus === 'complete') {
      // An installed pack keeps its state, but the catalog still owns where its
      // files live: a URL the publisher adds later (the address bundle was
      // never stamped before) must reach the installed row, or
      // `repairInstalledPacks` has nothing to fetch.
      if (await refreshInstalledRegionUrls(existing, entry)) written++;
      continue;
    }

    // The catalog is generated, so a field the generator forgets is a data bug
    // that must not take the whole catalog with it: one throw inside this loop
    // aborts every remaining region, leaving the install with no pack-backed
    // rows at all. That is silent (seeding is best-effort), and the symptoms
    // are indistinguishable from "no packs published" — auto-download skips
    // with `no-region` and the tree offers no covering pack. Skip the bad entry
    // and keep the rest.
    if (!entry.id || !entry.name || !entry.bounds) {
      logDiagnostic('regions', 'warn', 'skipping malformed catalog region', { id: entry.id });
      continue;
    }

    const region: Region = {
      id: entry.id,
      name: entry.name,
      bounds: entry.bounds,
      // NOT NULL in the regions table: a catalog that omits it would otherwise
      // fail the insert rather than seed the region without a version.
      version: entry.version ?? '1',
      // A row still marked `downloading` with no live download is a leftover
      // from a killed session (crash, force-quit, reload). Keeping it makes the
      // card show "Downloading…" forever with a Cancel button that has nothing
      // to abort. Reset it so the region reads as downloadable again.
      downloadStatus: orphanedDownloading(existing)
        ? 'none'
        : ((existing?.downloadStatus as RegionDownloadStatus) ?? 'none'),
      tilesSizeBytes: existing?.tilesSizeBytes ?? null,
      routingSizeBytes: existing?.routingSizeBytes ?? null,
      geocodingSizeBytes: entry.geocodingSizeBytes ?? null,
      downloadedAt: existing?.downloadedAt ?? null,
      lastUpdated: existing?.lastUpdated ?? null,
      driveKey: existing?.driveKey ?? null,
      geocodingUrl: catalogGeocodingUrl(entry),
      placesUrl: entry.placesUrl ?? null,
      placesSizeBytes: entry.placesSizeBytes ?? null,
      searchIndexUrl: entry.searchIndexUrl ?? null,
      searchIndexSizeBytes: entry.searchIndexSizeBytes ?? null,
      transitIndexUrl: entry.transitIndexUrl ?? null,
      transitIndexSizeBytes: entry.transitIndexSizeBytes ?? null,
      tileVersion: existing?.tileVersion ?? null,
      // Without this the row is persisted with no manifest, `downloadRegion`
      // falls back to the 50 MB-capped per-tile path, and auto-download skips
      // with `size-unknown` because there is nothing to size.
      assets: entry.assets,
    };

    if (existing && sameStoredRegion(existing, region)) continue;

    try {
      await upsertRegion(region);
      written++;
    } catch (error) {
      logDiagnostic('regions', 'warn', 'failed to seed catalog region', {
        id: entry.id,
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }

  logDiagnostic('regions', 'info', 'catalog seeded', {
    regions: manifest.regions.length,
    written,
    ms: Date.now() - startedAt,
  });
}
