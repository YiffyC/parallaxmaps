/**
 * Uncompressed tar extraction in JavaScript, on the device.
 *
 * Routing graphs ship as plain `.tar` (Valhalla tiles). Extraction used to go
 * through the Bare Hyperdrive worklet, which is gated off until its native
 * addons are embedded (see `hyperdriveBridge.workletEnabled`): every graph
 * install failed with "Hyperdrive worklet not available" and routing never ran
 * on-device. Tar is a trivial format, so it is read here with the synchronous
 * `expo-file-system` file handles instead — no native addon, no network.
 *
 * Supports ustar (name + prefix), GNU long names (`L`) and pax `path=` records,
 * regular files and directories. Links and devices are skipped. Entries that
 * would escape the destination (absolute paths, `..`) are rejected.
 */

/** Bytes read per call when copying a file's content. */
const COPY_CHUNK_BYTES = 4 * 1024 * 1024;
/** Yield to the JS event loop after this many entries so the UI keeps moving. */
const YIELD_EVERY_ENTRIES = 25;

const BLOCK = 512;

/** Minimal synchronous file access, as `expo-file-system`'s `File` provides. */
export interface TarFileSystem {
  /** Size in bytes of the archive at `path`. */
  size(path: string): number;
  /** Read `length` bytes at `offset` (fewer at end of file). */
  read(path: string, offset: number, length: number): Uint8Array;
  /** Create a directory and its parents. */
  mkdir(path: string): void;
  /** Create/truncate `path`, then append each chunk the writer receives. */
  openWriter(path: string): { write(bytes: Uint8Array): void; close(): void };
}

function readString(block: Uint8Array, start: number, length: number): string {
  let end = start;
  while (end < start + length && block[end] !== 0) end++;
  let out = '';
  for (let i = start; i < end; i++) out += String.fromCharCode(block[i]);
  // Names are UTF-8 on the wire.
  try {
    return decodeURIComponent(escape(out));
  } catch {
    return out;
  }
}

function readOctal(block: Uint8Array, start: number, length: number): number {
  const text = readString(block, start, length).trim();
  return text ? parseInt(text, 8) : 0;
}

function isZeroBlock(block: Uint8Array): boolean {
  for (let i = 0; i < block.length; i++) if (block[i] !== 0) return false;
  return true;
}

/** Normalise an entry path and refuse one that leaves the destination. */
export function safeEntryPath(name: string): string | null {
  const parts: string[] = [];
  for (const part of name.replace(/\\/g, '/').split('/')) {
    if (part === '' || part === '.') continue;
    if (part === '..') return null;
    parts.push(part);
  }
  if (name.startsWith('/')) return null;
  return parts.join('/');
}

function joinPath(dir: string, rel: string): string {
  return `${dir.replace(/\/+$/, '')}/${rel}`;
}

function parsePaxPath(bytes: Uint8Array): string | null {
  const text = readString(bytes, 0, bytes.length);
  for (const record of text.split('\n')) {
    const match = /^\d+ path=(.*)$/.exec(record);
    if (match) return match[1];
  }
  return null;
}

export interface TarExtractResult {
  files: number;
  directories: number;
  bytes: number;
}

/** Extract `archivePath` into `destDir` (created if missing). */
export async function extractTarWith(
  fs: TarFileSystem,
  archivePath: string,
  destDir: string,
): Promise<TarExtractResult> {
  const total = fs.size(archivePath);
  const result: TarExtractResult = { files: 0, directories: 0, bytes: 0 };
  fs.mkdir(destDir);

  let offset = 0;
  let pendingName: string | null = null;
  let entries = 0;

  while (offset + BLOCK <= total) {
    const header = fs.read(archivePath, offset, BLOCK);
    offset += BLOCK;
    if (header.length < BLOCK || isZeroBlock(header)) break;

    const size = readOctal(header, 124, 12);
    const type = String.fromCharCode(header[156] || 0x30);
    const dataStart = offset;
    offset += Math.ceil(size / BLOCK) * BLOCK;
    if (offset > total) throw new Error('truncated tar archive');

    // Metadata entries that rename the next entry.
    if (type === 'L') {
      pendingName = readString(fs.read(archivePath, dataStart, size), 0, size);
      continue;
    }
    if (type === 'x') {
      pendingName = parsePaxPath(fs.read(archivePath, dataStart, size)) ?? pendingName;
      continue;
    }
    if (type === 'g') continue;

    let name = pendingName;
    pendingName = null;
    if (name == null) {
      const base = readString(header, 0, 100);
      const ustar = readString(header, 257, 6).startsWith('ustar');
      const prefix = ustar ? readString(header, 345, 155) : '';
      name = prefix ? `${prefix}/${base}` : base;
    }

    const rel = safeEntryPath(name);
    if (rel === null) throw new Error(`unsafe tar entry: ${name}`);
    if (rel === '') continue; // "./"

    if (type === '5') {
      fs.mkdir(joinPath(destDir, rel));
      result.directories++;
    } else if (type === '0' || type === '\0' || type === '7') {
      const target = joinPath(destDir, rel);
      const slash = target.lastIndexOf('/');
      if (slash > 0) fs.mkdir(target.slice(0, slash));
      const writer = fs.openWriter(target);
      try {
        for (let done = 0; done < size; ) {
          const chunk = fs.read(
            archivePath,
            dataStart + done,
            Math.min(COPY_CHUNK_BYTES, size - done),
          );
          if (chunk.length === 0) throw new Error('truncated tar archive');
          writer.write(chunk);
          done += chunk.length;
        }
      } finally {
        writer.close();
      }
      result.files++;
      result.bytes += size;
    }
    // Links, devices, FIFOs: nothing a routing graph needs.

    if (++entries % YIELD_EVERY_ENTRIES === 0) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  }

  return result;
}
