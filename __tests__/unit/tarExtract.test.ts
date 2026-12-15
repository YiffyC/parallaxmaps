/**
 * On-device tar extraction (routing graphs), against archives built by the
 * system `tar`, read through a node:fs adapter with the same contract as the
 * expo-file-system handles used on the device.
 */
import { execFileSync } from 'node:child_process';
import {
  closeSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  readSync,
  rmSync,
  statSync,
  writeFileSync,
  writeSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { extractTarWith, safeEntryPath, type TarFileSystem } from '../../src/utils/tarExtract';

const nodeFs: TarFileSystem = {
  size: (path) => statSync(path).size,
  read: (path, offset, length) => {
    const fd = openSync(path, 'r');
    try {
      const buf = Buffer.alloc(length);
      const n = readSync(fd, buf, 0, length, offset);
      return new Uint8Array(buf.buffer, buf.byteOffset, n);
    } finally {
      closeSync(fd);
    }
  },
  mkdir: (path) => mkdirSync(path, { recursive: true }),
  openWriter: (path) => {
    const fd = openSync(path, 'w');
    return {
      write: (bytes) => {
        writeSync(fd, bytes);
      },
      close: () => closeSync(fd),
    };
  },
};

let work: string;
beforeEach(() => {
  work = mkdtempSync(join(tmpdir(), 'tar-extract-'));
});
afterEach(() => rmSync(work, { recursive: true, force: true }));

function buildGraphLikeTar(format: 'ustar' | 'pax' | 'gnutar'): string {
  const src = join(work, 'src');
  mkdirSync(join(src, '0', '003'), { recursive: true });
  mkdirSync(join(src, '2', '000', '818'), { recursive: true });
  writeFileSync(join(src, '0', '003', '105.gph'), Buffer.from('level0-tile'));
  // Larger than one copy chunk would be in a small test: exercise padding.
  const big = Buffer.alloc(5 * 1024 * 1024 + 7, 0xab);
  writeFileSync(join(src, '2', '000', '818', '609.gph'), big);
  const longDir = join(src, 'a'.repeat(60), 'b'.repeat(60));
  mkdirSync(longDir, { recursive: true });
  writeFileSync(join(longDir, 'long-name-tile.gph'), Buffer.from('long'));
  const out = join(work, `graph-${format}.tar`);
  // COPYFILE_DISABLE: macOS tar otherwise adds AppleDouble `._*` entries.
  execFileSync('tar', ['--format', format, '-cf', out, '-C', src, '.'], {
    env: { ...process.env, COPYFILE_DISABLE: '1' },
  });
  return out;
}

describe('extractTarWith', () => {
  it.each(['ustar', 'pax', 'gnutar'] as const)(
    'extracts a Valhalla-style %s archive byte for byte',
    async (format) => {
      let archive: string;
      try {
        archive = buildGraphLikeTar(format);
      } catch {
        // This system tar does not write the format: nothing to check.
        return;
      }
      const dest = join(work, 'out');

      const result = await extractTarWith(nodeFs, archive, dest);

      expect(result.files).toBe(3);
      expect(readFileSync(join(dest, '0', '003', '105.gph'), 'utf8')).toBe('level0-tile');
      const big = readFileSync(join(dest, '2', '000', '818', '609.gph'));
      expect(big.length).toBe(5 * 1024 * 1024 + 7);
      expect(big.every((b) => b === 0xab)).toBe(true);
      expect(
        readFileSync(join(dest, 'a'.repeat(60), 'b'.repeat(60), 'long-name-tile.gph'), 'utf8'),
      ).toBe('long');
    },
  );

  it('rejects a truncated archive', async () => {
    // One large file, cut inside its data. (Cutting a multi-entry archive at a
    // fixed offset depends on the entry order, which differs between bsdtar on
    // macOS and GNU tar on Linux: the cut can land cleanly between entries.)
    const src = join(work, 'single');
    mkdirSync(src, { recursive: true });
    writeFileSync(join(src, 'big.gph'), Buffer.alloc(1024 * 1024, 0xcd));
    const archive = join(work, 'single.tar');
    execFileSync('tar', ['--format', 'ustar', '-cf', archive, '-C', src, 'big.gph'], {
      env: { ...process.env, COPYFILE_DISABLE: '1' },
    });
    const cut = join(work, 'cut.tar');
    writeFileSync(cut, readFileSync(archive).subarray(0, 512 + 100 * 1024));
    await expect(extractTarWith(nodeFs, cut, join(work, 'out'))).rejects.toThrow(/truncated/);
  });

  it('extracts nothing from an empty archive', async () => {
    const empty = join(work, 'empty.tar');
    writeFileSync(empty, Buffer.alloc(1024));
    await expect(extractTarWith(nodeFs, empty, join(work, 'out'))).resolves.toEqual({
      files: 0,
      directories: 0,
      bytes: 0,
    });
  });
});

describe('safeEntryPath', () => {
  it('normalises ./ prefixes and keeps nested paths', () => {
    expect(safeEntryPath('./0/003/105.gph')).toBe('0/003/105.gph');
    expect(safeEntryPath('./')).toBe('');
  });

  it('refuses entries that escape the destination', () => {
    expect(safeEntryPath('../etc/passwd')).toBeNull();
    expect(safeEntryPath('0/../../x')).toBeNull();
    expect(safeEntryPath('/abs/path')).toBeNull();
  });
});
