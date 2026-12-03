import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const SCRIPT = resolve(__dirname, '../../scripts/sync-geofabrik-bounds.mjs');

/** Runs the ESM script's exported functions in a child node (Jest is CJS here). */
function run(expr: string, input: unknown): unknown {
  const dir = mkdtempSync(join(tmpdir(), 'sync-bounds-'));
  const file = join(dir, 'input.json');
  writeFileSync(file, JSON.stringify(input));
  const code = `
    const m = await import(${JSON.stringify(`file://${SCRIPT}`)});
    const input = JSON.parse((await import('node:fs')).readFileSync(${JSON.stringify(file)}, 'utf8'));
    const out = (${expr})(m, input);
    process.stdout.write(JSON.stringify(out === undefined ? null : out));
  `;
  const stdout = execFileSync(process.execPath, ['--input-type=module', '-e', code], {
    cwd: resolve(__dirname, '../..'),
  });
  return JSON.parse(stdout.toString());
}

const square = (w: number, s: number, e: number, n: number) => ({
  type: 'Polygon',
  coordinates: [
    [
      [w, s],
      [e, s],
      [e, n],
      [w, n],
      [w, s],
    ],
  ],
});

describe('sync-geofabrik-bounds', () => {
  it('rounds a polygon box outwards to 0.01°', () => {
    expect(run('(m, g) => m.polygonBounds(g)', square(2.8412, 46.1501, 5.5199, 48.4))).toEqual({
      minLat: 46.15,
      maxLat: 48.4,
      minLng: 2.84,
      maxLng: 5.52,
    });
  });

  it('refuses an antimeridian polygon (box wider than a hemisphere)', () => {
    expect(run('(m, g) => m.polygonBounds(g)', square(-179.9, -17, 169.9, 22))).toBeNull();
  });

  it('rewrites only bounds whose path has an extract, keeps antimeridian ones', () => {
    const source = [
      '      {',
      "        name: 'Bourgogne',",
      "        path: 'europe/france/bourgogne',",
      '        bounds: { minLat: 46.2, maxLat: 48.2, minLng: 3.4, maxLng: 5.5 },',
      '      },',
      '      {',
      "        name: 'Fiji',",
      "        path: 'australia-oceania/fiji',",
      '        bounds: { minLat: -21, maxLat: -12, minLng: 176, maxLng: -178 },',
      '      },',
      '      {',
      "        name: 'Nowhere',",
      "        path: 'europe/nowhere',",
      '        bounds: { minLat: 1, maxLat: 2, minLng: 1, maxLng: 2 },',
      '      },',
    ].join('\n');
    const index = {
      features: [
        {
          properties: {
            urls: {
              pbf: 'https://download.geofabrik.de/europe/france/bourgogne/bourgogne-latest.osm.pbf',
            },
          },
          geometry: square(2.84, 46.15, 5.52, 48.4),
        },
        {
          properties: {
            urls: {
              pbf: 'https://download.geofabrik.de/australia-oceania/fiji/fiji-latest.osm.pbf',
            },
          },
          geometry: square(-180, -21, 180, -12),
        },
      ],
    };
    const out = run('(m, i) => m.syncTreeSource(i.source, m.boundsByUrl(i.index))', {
      source,
      index,
    }) as { source: string; changed: string[]; kept: string[]; unmatched: string[] };
    expect(out.source).toContain(
      'bounds: { minLat: 46.15, maxLat: 48.4, minLng: 2.84, maxLng: 5.52 },',
    );
    expect(out.source).toContain('minLng: 176, maxLng: -178');
    expect(out.changed).toEqual(['europe/france/bourgogne']);
    expect(out.kept).toEqual(['australia-oceania/fiji']);
    expect(out.unmatched).toEqual(['europe/nowhere']);
  });
});
