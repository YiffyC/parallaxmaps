import type * as SQLite from 'expo-sqlite';
import { logDiagnostic } from '../diagnostics/diagnosticsLog';

/** DETACH fails while another statement is running; give it a few tries. */
export async function detachWithRetry(
  db: Pick<SQLite.SQLiteDatabase, 'runAsync'>,
  alias: string,
  regionId: string,
  attempts = 5,
  delayMs = 250,
): Promise<boolean> {
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      await db.runAsync(`DETACH DATABASE ${alias}`);
      return true;
    } catch (error) {
      if (attempt === attempts) {
        logDiagnostic('regions', 'warn', 'geocoding detach failed', {
          regionId,
          error: error instanceof Error ? error.message : String(error),
        });
        return false;
      }
      await new Promise((resolve) => setTimeout(resolve, delayMs * attempt));
    }
  }
  return false;
}
