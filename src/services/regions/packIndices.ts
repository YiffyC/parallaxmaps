/**
 * Region-pack search index.
 *
 * A downloaded pack may ship an optional SQLite artifact that keeps Overpass
 * off the critical path for the covered area: `search.sqlite`, the named OSM
 * POIs (see `services/poi/localPoiIndex`). Packs may also list a transit index
 * and timetable; the app no longer uses them (transit was removed).
 *
 * The index is optional: a pack without it behaves exactly as before, falling
 * back to the network. Import is best-effort and idempotent — the download flow
 * must not fail because an index could not be read.
 *
 * The pack builder produces them from the same OSM snapshot as the pack's other
 * assets and lists them in the pack index, so their bytes are covered by the
 * region manifest's `contentHash`.
 */

import * as FileSystem from 'expo-file-system/legacy';

import { importLocalPoiIndexFromPack } from '../poi/localPoiIndex';
import { logDiagnostic } from '../diagnostics/diagnosticsLog';

export interface PackBoundaries {
  minLat: number;
  maxLat: number;
  minLng: number;
  maxLng: number;
}

export interface PackIndexImportResult {
  poiRows: number;
}

const EMPTY_RESULT: PackIndexImportResult = { poiRows: 0 };

async function fileExists(path: string): Promise<boolean> {
  try {
    const info = await FileSystem.getInfoAsync(path);
    return info.exists && !info.isDirectory;
  } catch {
    return false;
  }
}

/**
 * Import whichever search indices the pack contains.
 *
 * Never throws: a malformed index logs a diagnostic and leaves the previous
 * data in place, so a bad pack degrades to network fallback instead of a broken
 * download.
 */
export async function importPackSearchIndices(
  regionId: string,
  dirPath: string,
  bounds: PackBoundaries,
): Promise<PackIndexImportResult> {
  const geoBounds = {
    south: bounds.minLat,
    west: bounds.minLng,
    north: bounds.maxLat,
    east: bounds.maxLng,
  };
  const result: PackIndexImportResult = { ...EMPTY_RESULT };

  const poiPath = `${dirPath}/search.sqlite`;
  if (await fileExists(poiPath)) {
    try {
      result.poiRows = await importLocalPoiIndexFromPack(poiPath, regionId, geoBounds);
      logDiagnostic('regions', 'info', 'imported pack POI index', {
        regionId,
        rows: result.poiRows,
      });
    } catch (err) {
      logDiagnostic('regions', 'warn', 'pack POI index import failed', {
        regionId,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  return result;
}
