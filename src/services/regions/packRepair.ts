import * as FileSystem from 'expo-file-system/legacy';
import NetInfo from '@react-native-community/netinfo';
import { useSettingsStore } from '../../stores/settingsStore';
import { allowsAutomaticNetwork } from '../network/networkMode';
import { isMeteredConnection } from '../traffic/densityPolicy';
import { getDatabase } from '../database/init';
import { logDiagnostic } from '../diagnostics/diagnosticsLog';
import type { Region } from '../../models/region';
import { getDownloadedRegions } from './regionRepository';
import { importPackSearchIndices } from './packIndices';
import { downloadAndImportGeocodingBundle } from './downloadService';
import {
  downloadRoutingGraphsForRegion,
  regionMissingRoutingGraph,
} from '../routing/routingGraphs';

/**
 * Finishes installed packs whose search data never arrived.
 *
 * Two bugs left downloaded regions marked "complete" with no search data:
 * - every pack import opened `file:///…` as a database name, so SQLite read an
 *   empty file and imported 0 places;
 * - the catalog never advertised the address bundle, so it was never fetched.
 *
 * Both files are cheap to recover: `search.sqlite` is still on disk, and the
 * address bundle is one download. This runs once per launch, region by region,
 * and only acts on a region that has no rows at all, so a healthy install
 * costs two COUNT queries per region.
 */
export interface PackRepairDeps {
  regions: () => Promise<Region[]>;
  poiRows: (regionId: string) => Promise<number>;
  addressRows: (regionId: string) => Promise<number>;
  fileExists: (path: string) => Promise<boolean>;
  importSearch: (region: Region, dir: string) => Promise<number>;
  importAddresses: (region: Region, dir: string) => Promise<void>;
  /** Drop a region's addresses (before re-importing an interrupted bundle). */
  clearAddresses: (regionId: string) => Promise<void>;
  /**
   * May the address bundle be fetched now? It is a download (Hessen: 345 MB),
   * so it follows the region auto-download rules: not on a metered link unless
   * the user allowed it, and never in offline network mode.
   */
  mayDownload: () => Promise<boolean>;
  /** Does this region lack the on-device routing graph it should have? */
  routingMissing: (region: Region) => Promise<boolean>;
  /** Fetch the region's routing graph(s); resolves true when one landed. */
  installRouting: (region: Region) => Promise<boolean>;
  documentDirectory: string | null;
}

export interface PackRepairReport {
  /** Regions whose places were re-imported from the `search.sqlite` on disk. */
  places: string[];
  /** Regions whose address bundle was downloaded and imported. */
  addresses: string[];
  /** Regions whose addresses wait for Wi-Fi (or for the cellular opt-in). */
  deferred: string[];
  /** Regions whose missing on-device routing graph was downloaded. */
  routing: string[];
  /** Regions where a repair step threw (logged, retried next launch). */
  failed: string[];
}

async function countRows(table: 'osm_pois' | 'geocoding_data', regionId: string): Promise<number> {
  const db = await getDatabase();
  const row = await db.getFirstAsync<{ n: number }>(
    `SELECT COUNT(*) AS n FROM ${table} WHERE region_id = ?`,
    [regionId],
  );
  return row?.n ?? 0;
}

const defaultDeps: PackRepairDeps = {
  regions: getDownloadedRegions,
  poiRows: (id) => countRows('osm_pois', id),
  addressRows: (id) => countRows('geocoding_data', id),
  fileExists: async (path) => (await FileSystem.getInfoAsync(path)).exists,
  importSearch: async (region, dir) =>
    (await importPackSearchIndices(region.id, dir, region.bounds)).poiRows,
  importAddresses: (region, dir) => downloadAndImportGeocodingBundle(region, dir),
  clearAddresses: async (regionId) => {
    const db = await getDatabase();
    await db.runAsync('DELETE FROM geocoding_data WHERE region_id = ?', [regionId]);
  },
  mayDownload: async () => {
    if (!allowsAutomaticNetwork()) return false;
    const state = await NetInfo.fetch();
    if (!state.isConnected) return false;
    const details = state.details as { isConnectionExpensive?: boolean } | null;
    const metered = isMeteredConnection(state.type, details?.isConnectionExpensive);
    return !metered || useSettingsStore.getState().allowMeteredRegionDownloads;
  },
  routingMissing: regionMissingRoutingGraph,
  installRouting: async (region) =>
    (await downloadRoutingGraphsForRegion(region)).installed.length > 0,
  documentDirectory: FileSystem.documentDirectory,
};

export async function repairInstalledPacks(
  deps: PackRepairDeps = defaultDeps,
): Promise<PackRepairReport> {
  const report: PackRepairReport = {
    places: [],
    addresses: [],
    routing: [],
    deferred: [],
    failed: [],
  };
  let mayDownload: boolean | null = null;
  if (!deps.documentDirectory) return report;

  for (const region of await deps.regions()) {
    const dir = `${deps.documentDirectory}regions/${region.id}/`;
    try {
      if ((await deps.poiRows(region.id)) === 0 && (await deps.fileExists(`${dir}search.sqlite`))) {
        const rows = await deps.importSearch(region, dir);
        if (rows > 0) report.places.push(region.id);
      }
      // Packs installed before per-pack graphs were fetched have none, so every
      // route went online. One download (50-125 MB) makes routing on-device.
      if (await deps.routingMissing(region)) {
        mayDownload ??= await deps.mayDownload();
        if (mayDownload) {
          if (await deps.installRouting(region)) report.routing.push(region.id);
        } else {
          report.deferred.push(region.id);
        }
      }
      // The import deletes its bundle only once every row is in, so a bundle
      // still on disk means an import that was cut short (app killed, step
      // timeout): its rows are partial and would otherwise stay that way.
      const interrupted = await deps.fileExists(`${dir}geocoding-data.sqlite`);
      if (region.geocodingUrl && (interrupted || (await deps.addressRows(region.id)) === 0)) {
        mayDownload ??= await deps.mayDownload();
        if (!mayDownload && !interrupted) {
          if (!report.deferred.includes(region.id)) report.deferred.push(region.id);
          continue;
        }
        // Rows carry no unique key, so a partial import is cleared, not topped up.
        if (interrupted) await deps.clearAddresses(region.id);
        await deps.importAddresses(region, dir);
        if ((await deps.addressRows(region.id)) > 0) report.addresses.push(region.id);
      }
    } catch (error) {
      report.failed.push(region.id);
      logDiagnostic('regions', 'warn', 'pack repair failed', {
        regionId: region.id,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  if (
    report.places.length +
      report.addresses.length +
      report.routing.length +
      report.deferred.length +
      report.failed.length >
    0
  ) {
    logDiagnostic('regions', 'info', 'pack repair', { ...report });
  }
  return report;
}
