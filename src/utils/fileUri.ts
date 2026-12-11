/** Convert a filesystem path to a `file://` URI (idempotent). */
export function toFileUri(path: string): string {
  return path.startsWith('file://') ? path : `file://${path}`;
}

/**
 * Convert a `file://` URI to the filesystem path that native APIs expect.
 *
 * VisionCamera's `createRecorder({ filePath })` requires a path, not a URI: the
 * native recorder calls `URL(fileURLWithPath:)`, so a `file:///var/...` value
 * becomes a literal `file:` path component and the recording is never written
 * where the app looks for it.
 */
export function toFilePath(uriOrPath: string): string {
  if (!uriOrPath.startsWith('file://')) return uriOrPath;
  return decodeURIComponent(uriOrPath.slice('file://'.length));
}

/**
 * Split a database file into the `(name, directory)` pair `openDatabaseAsync`
 * takes.
 *
 * expo-sqlite joins its first argument onto a directory (its own `SQLite/`
 * folder by default), so passing a pack's `file:///var/.../search.sqlite` opens
 * `Documents/SQLite/file:/var/.../search.sqlite` instead: an empty database
 * created on the spot. Every pack import then read zero rows.
 */
export function sqliteFileLocation(uriOrPath: string): { name: string; directory: string } {
  const path = toFilePath(uriOrPath);
  const slash = path.lastIndexOf('/');
  if (slash < 0) throw new Error(`not an absolute database path: ${uriOrPath}`);
  return { name: path.slice(slash + 1), directory: slash === 0 ? '/' : path.slice(0, slash) };
}
