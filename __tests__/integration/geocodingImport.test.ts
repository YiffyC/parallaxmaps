/**
 * Region-pack address import, against real SQLite (ATTACH, triggers, FTS5).
 *
 * Re-downloading a region used to append a second full copy of its addresses:
 * `geocoding_data` has no natural unique key, so `INSERT OR IGNORE` ignored
 * nothing, and the search-index triggers paid for every duplicate.
 */
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

jest.mock('expo-sqlite', () => ({}));
jest.mock('../../src/services/diagnostics/diagnosticsLog', () => ({ logDiagnostic: jest.fn() }));
jest.mock('../../src/services/gun/init', () => ({ getGun: jest.fn() }));
jest.mock('../../src/services/identity/signing', () => ({
  signEvent: jest.fn(),
  verifyEvent: jest.fn(),
}));
jest.mock('../../src/services/identity/keypair', () => ({ getOrCreateKeypair: jest.fn() }));

import { SEARCH_DOCS_DDL } from '../../src/services/database/init';
import {
  importGeocodingViaAttach,
  type AttachDb,
} from '../../src/services/regions/geocodingImport';

const GEOCODING_DDL = `
  CREATE TABLE geocoding_data (
    id INTEGER PRIMARY KEY AUTOINCREMENT, text TEXT NOT NULL, type TEXT NOT NULL,
    housenumber TEXT, street TEXT, city TEXT, state TEXT, postcode TEXT, country TEXT,
    lat REAL NOT NULL, lng REAL NOT NULL, region_id TEXT
  );`;

function adapter(db: DatabaseSync): AttachDb {
  return {
    runAsync: (async (sql: string, params: unknown[] = []) => {
      const r = db.prepare(sql).run(...(params as never[]));
      return { changes: Number(r.changes), lastInsertRowId: Number(r.lastInsertRowid) };
    }) as never,
    getFirstAsync: (async (sql: string, params: unknown[] = []) =>
      db.prepare(sql).get(...(params as never[])) ?? null) as never,
    withTransactionAsync: async (task: () => Promise<void>) => {
      db.exec('BEGIN');
      try {
        await task();
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
  };
}

describe('importGeocodingViaAttach', () => {
  let dir: string;
  let packPath: string;
  let app: DatabaseSync;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'geoimport-'));
    packPath = join(dir, 'geocoding-data.sqlite');
    const pack = new DatabaseSync(packPath);
    pack.exec(GEOCODING_DDL);
    const insert = pack.prepare(
      `INSERT INTO geocoding_data (text, type, street, city, postcode, country, lat, lng)
       VALUES (?, ?, ?, ?, ?, 'FR', ?, ?)`,
    );
    insert.run(
      '16 Auberge de Poil, Poil',
      'place',
      'Auberge de Poil',
      'Poil',
      '58170',
      46.868,
      4.07,
    );
    insert.run('1 Rue du Pont, Decize', 'address', 'Rue du Pont', 'Decize', '58300', 46.83, 3.46);
    insert.run('2 Rue du Pont, Decize', 'address', 'Rue du Pont', 'Decize', '58300', 46.831, 3.46);
    pack.close();

    app = new DatabaseSync(':memory:');
    app.exec(`
      CREATE TABLE places (
        rowid INTEGER PRIMARY KEY, uuid TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
        category TEXT NOT NULL, lat REAL NOT NULL, lng REAL NOT NULL, brand_name TEXT,
        address_street TEXT, address_city TEXT, address_state TEXT, address_postcode TEXT,
        address_country TEXT, review_count INTEGER DEFAULT 0, status TEXT NOT NULL DEFAULT 'open'
      );
      ${GEOCODING_DDL}
    `);
    app.exec(SEARCH_DOCS_DDL);
    // Another region's addresses must survive a Bourgogne re-import.
    app
      .prepare(
        `INSERT INTO geocoding_data (text, type, city, country, lat, lng, region_id)
         VALUES ('1 Rue de Rivoli, Paris', 'address', 'Paris', 'FR', 48.86, 2.35, 'fr-paris')`,
      )
      .run();
  });

  afterEach(() => {
    app.close();
    rmSync(dir, { recursive: true, force: true });
  });

  const count = (sql: string, ...params: string[]) =>
    (app.prepare(sql).get(...params) as { n: number }).n;

  it('imports every pack row under the region id, indexed for search', async () => {
    await expect(
      importGeocodingViaAttach(adapter(app), packPath, 'europe-france-bourgogne'),
    ).resolves.toBe(true);

    expect(
      count(
        'SELECT COUNT(*) AS n FROM geocoding_data WHERE region_id = ?',
        'europe-france-bourgogne',
      ),
    ).toBe(3);
    expect(
      count(`SELECT COUNT(*) AS n FROM search_docs_fts WHERE search_docs_fts MATCH '"poil"*'`),
    ).toBeGreaterThan(0);
  });

  it('replaces the region on a re-import instead of stacking a second copy', async () => {
    const db = adapter(app);
    await importGeocodingViaAttach(db, packPath, 'europe-france-bourgogne');
    await importGeocodingViaAttach(db, packPath, 'europe-france-bourgogne');
    await importGeocodingViaAttach(db, packPath, 'europe-france-bourgogne');

    expect(
      count(
        'SELECT COUNT(*) AS n FROM geocoding_data WHERE region_id = ?',
        'europe-france-bourgogne',
      ),
    ).toBe(3);
    // The search index follows: no ghost documents from the earlier copies.
    expect(
      count(`SELECT COUNT(*) AS n FROM search_docs_fts WHERE search_docs_fts MATCH '"decize"*'`),
    ).toBe(2);
    expect(count('SELECT COUNT(*) AS n FROM geocoding_data WHERE region_id = ?', 'fr-paris')).toBe(
      1,
    );
  });

  it('returns false and changes nothing for a bundle without geocoding_data', async () => {
    const emptyPath = join(dir, 'empty.sqlite');
    const empty = new DatabaseSync(emptyPath);
    empty.exec('CREATE TABLE other (x INTEGER)');
    empty.close();

    await expect(
      importGeocodingViaAttach(adapter(app), emptyPath, 'europe-france-bourgogne'),
    ).resolves.toBe(false);
    expect(count('SELECT COUNT(*) AS n FROM geocoding_data')).toBe(1);
  });
});
