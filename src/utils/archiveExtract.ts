import { extractTar as extractTarViaWorklet } from '../services/sync/hyperdriveBridge';
import { extractTarWith, type TarFileSystem } from './tarExtract';

/**
 * The parts of `expo-file-system`'s object API used here. `src/types/modules.d.ts`
 * declares the module with the legacy functions only, so these are typed
 * locally and resolved at runtime.
 */
interface FileHandle {
  offset: number | null;
  readBytes(length: number): Uint8Array;
  writeBytes(bytes: Uint8Array): void;
  close(): void;
}
interface ExpoFile {
  readonly exists: boolean;
  readonly size: number | null;
  create(options?: { intermediates?: boolean; overwrite?: boolean }): void;
  delete(): void;
  open(mode?: string): FileHandle;
}
interface ExpoDirectory {
  readonly exists: boolean;
  create(options?: { intermediates?: boolean; idempotent?: boolean }): void;
}
interface ExpoFileSystemObjects {
  File: new (uri: string) => ExpoFile;
  Directory: new (uri: string) => ExpoDirectory;
  FileMode: { ReadOnly: string; WriteOnly: string };
}

function expoFileObjects(): ExpoFileSystemObjects {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return require('expo-file-system') as ExpoFileSystemObjects;
}

function toUri(path: string): string {
  return path.startsWith('file://') ? path : `file://${path}`;
}

/** `expo-file-system` file handles behind the {@link TarFileSystem} contract. */
function expoTarFileSystem(): TarFileSystem & { closeAll(): void } {
  const { File, Directory, FileMode } = expoFileObjects();
  const readers = new Map<string, FileHandle>();
  const reader = (path: string): FileHandle => {
    let handle = readers.get(path);
    if (!handle) {
      handle = new File(toUri(path)).open(FileMode.ReadOnly);
      readers.set(path, handle);
    }
    return handle;
  };
  return {
    size: (path) => new File(toUri(path)).size ?? 0,
    read: (path, offset, length) => {
      const handle = reader(path);
      handle.offset = offset;
      return handle.readBytes(length);
    },
    mkdir: (path) => {
      const dir = new Directory(toUri(path));
      if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
    },
    openWriter: (path) => {
      const file = new File(toUri(path));
      if (file.exists) file.delete();
      file.create({ intermediates: true });
      const handle = file.open(FileMode.WriteOnly);
      return {
        write: (bytes) => handle.writeBytes(bytes),
        close: () => handle.close(),
      };
    },
    closeAll: () => {
      for (const handle of readers.values()) handle.close();
      readers.clear();
    },
  };
}

/**
 * Extract a tar archive into `destDir`.
 *
 * A plain `.tar` (routing graphs, peer `routing.tar`) is extracted on-device in
 * JavaScript; only a gzipped archive still needs the Bare worklet. The worklet
 * is gated off in current builds, which made every routing graph install fail
 * with "Hyperdrive worklet not available".
 */
export async function extractTar(srcPath: string, destDir: string): Promise<void> {
  if (/\.(tgz|gz)$/i.test(srcPath)) {
    await extractTarViaWorklet(srcPath, destDir);
    return;
  }
  const fs = expoTarFileSystem();
  try {
    await extractTarWith(fs, srcPath, destDir);
  } finally {
    fs.closeAll();
  }
}
