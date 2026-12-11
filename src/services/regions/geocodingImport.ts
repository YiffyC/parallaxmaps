/**
 * Region-pack address import into the app database.
 */
import type * as SQLite from 'expo-sqlite';
import { sqliteFileLocation } from '../../utils/fileUri';
import { detachWithRetry } from './sqliteAttach';

/** The part of the expo-sqlite connection the import uses. */
export type AttachDb = Pick<
  SQLite.SQLiteDatabase,
  'runAsync' | 'getFirstAsync' | 'withTransactionAsync'
>;

/**
 * Copy a geocoding bundle into the app database in one statement.
 *
 * ATTACH takes a filesystem path, not a `file://` URI. Returns false when the
 * bundle has no `geocoding_data` table, so the caller can fall back.
 */
export async function importGeocodingViaAttach(
  appDb: AttachDb,
  dbPath: string,
  regionId: string,
): Promise<boolean> {
  const path = sqliteFileLocation(dbPath);
  const attachPath = `${path.directory}/${path.name}`.replace(/'/g, "''");
  // A name per import: a DETACH that fails (a search statement still running on
  // the shared connection) used to leave `geopack` attached, and the next
  // region's ATTACH then failed with "database geopack is already in use".
  const alias = `geopack_${Date.now().toString(36)}_${Math.floor(Math.random() * 1e6)}`;
  await appDb.runAsync(`ATTACH DATABASE '${attachPath}' AS ${alias}`);
  try {
    const table = await appDb.getFirstAsync<{ name: string }>(
      `SELECT name FROM ${alias}.sqlite_master WHERE type = 'table' AND name = 'geocoding_data'`,
    );
    if (!table) return false;
    // Replace, not append: `geocoding_data` has no natural unique key, so
    // `OR IGNORE` never ignored anything and every re-download of a region
    // (repair, update, the duplicate auto-download) stacked another full copy
    // of its addresses — and of their search-index entries.
    await appDb.withTransactionAsync(async () => {
      await appDb.runAsync('DELETE FROM geocoding_data WHERE region_id = ?', [regionId]);
      await appDb.runAsync(
        `INSERT OR IGNORE INTO geocoding_data
           (text, type, housenumber, street, city, state, postcode, country, lat, lng, region_id)
         SELECT text, type, housenumber, street, city, state, postcode, country, lat, lng, ?
           FROM ${alias}.geocoding_data`,
        [regionId],
      );
    });
    return true;
  } finally {
    await detachWithRetry(appDb, alias, regionId);
  }
}
