import * as FileSystem from 'expo-file-system/legacy';
import { logDiagnostic } from '../diagnostics/diagnosticsLog';
import { SKIPPED_PACK_ASSETS } from './packSummary';

/**
 * Deletes pack files the app no longer uses from regions downloaded before
 * transit was removed: `transit.sqlite` and `transit-timetable.sqlite`. The
 * Paris timetable alone is about 640 MB, so leaving them would keep that space
 * taken for nothing. New downloads never fetch them (see `SKIPPED_PACK_ASSETS`).
 *
 * Idempotent and best-effort: a file that cannot be read or deleted is skipped.
 * Resolves with the number of bytes freed.
 */
export async function removeRetiredPackAssets(
  fs: Pick<
    typeof FileSystem,
    'documentDirectory' | 'readDirectoryAsync' | 'getInfoAsync' | 'deleteAsync'
  > = FileSystem,
): Promise<number> {
  if (!fs.documentDirectory) return 0;
  const root = `${fs.documentDirectory}regions/`;
  let regionDirs: string[];
  try {
    regionDirs = await fs.readDirectoryAsync(root);
  } catch {
    return 0; // No regions downloaded yet.
  }

  let freed = 0;
  let removed = 0;
  for (const dir of regionDirs) {
    for (const name of SKIPPED_PACK_ASSETS) {
      const path = `${root}${dir}/${name}`;
      try {
        const info = await fs.getInfoAsync(path);
        if (!info.exists || info.isDirectory) continue;
        await fs.deleteAsync(path, { idempotent: true });
        freed += 'size' in info && typeof info.size === 'number' ? info.size : 0;
        removed += 1;
      } catch {
        // Unreadable or locked: try again next launch.
      }
    }
  }
  if (removed > 0) {
    logDiagnostic('regions', 'info', 'removed retired transit pack files', {
      files: removed,
      bytes: freed,
    });
  }
  return freed;
}
