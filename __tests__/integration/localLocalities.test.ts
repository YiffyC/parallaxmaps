/**
 * Towns and villages from the address index, against real SQLite + FTS5.
 *
 * Region packs ship no `place=town/village` nodes and the bundled city list
 * stops at ~6k cities, so typing "Jouy en j" answered "No places match"
 * offline even though the pack holds Jouy-en-Josas addresses. These run the
 * production DDL and the production query.
 */
import { DatabaseSync } from 'node:sqlite';

jest.mock('expo-sqlite', () => ({}));
jest.mock('../../src/services/gun/init', () => ({ getGun: jest.fn() }));
jest.mock('../../src/services/identity/signing', () => ({
  signEvent: jest.fn(),
  verifyEvent: jest.fn(),
}));
jest.mock('../../src/services/identity/keypair', () => ({ getOrCreateKeypair: jest.fn() }));

const mockHolder: { db: DatabaseSync | null } = { db: null };
jest.mock('../../src/services/database/init', () => {
  const actual = jest.requireActual('../../src/services/database/init');
  return {
    ...actual,
    getDatabase: async () => {
      const db = mockHolder.db;
      if (!db) throw new Error('test database not initialised');
      return {
        getAllAsync: async (sql: string, params: unknown[] = []) =>
          db.prepare(sql).all(...(params as never[])),
      };
    },
  };
});

import { SEARCH_DOCS_DDL } from '../../src/services/database/init';
import {
  normalizeLocalityName,
  searchLocalLocalities,
} from '../../src/services/search/searchIndex';

const BOURGOGNE_USER = { lat: 46.84, lng: 3.46 };

function createDb(): DatabaseSync {
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE places (
      rowid INTEGER PRIMARY KEY, uuid TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
      category TEXT NOT NULL, lat REAL NOT NULL, lng REAL NOT NULL, brand_name TEXT,
      address_street TEXT, address_city TEXT, address_state TEXT, address_postcode TEXT,
      address_country TEXT, review_count INTEGER DEFAULT 0, status TEXT NOT NULL DEFAULT 'open'
    );
    CREATE TABLE geocoding_data (
      id INTEGER PRIMARY KEY AUTOINCREMENT, text TEXT NOT NULL, type TEXT NOT NULL,
      housenumber TEXT, street TEXT, city TEXT, state TEXT, postcode TEXT, country TEXT,
      lat REAL NOT NULL, lng REAL NOT NULL, region_id TEXT
    );
  `);
  db.exec(SEARCH_DOCS_DDL);
  const insert = db.prepare(
    `INSERT INTO geocoding_data (text, type, housenumber, street, city, country, lat, lng, region_id)
     VALUES (?, 'address', ?, ?, ?, 'FR', ?, ?, ?)`,
  );
  const add = (city: string, street: string, lat: number, lng: number, region: string, n = 3) => {
    for (let i = 1; i <= n; i++) {
      insert.run(`${i} ${street}, ${city}`, String(i), street, city, lat + i * 1e-4, lng, region);
    }
  };
  add('Jouy-en-Josas', 'Rue du Temple', 48.765, 2.164, 'fr-paris', 4);
  add('JOUY-EN-JOSAS', 'Avenue Jean Jaurès', 48.763, 2.168, 'fr-paris', 1);
  add('Jouy-le-Moutier', 'Rue de Vauréal', 49.01, 2.04, 'fr-paris');
  add('Jouy', 'Rue de la Mairie', 47.98, 3.49, 'europe-france-bourgogne');
  add('Saint-Rémy', 'Rue du Château', 46.77, 4.82, 'europe-france-bourgogne');
  // A village known only through one `place` row (Poil, 58170, Nièvre).
  db.prepare(
    `INSERT INTO geocoding_data (text, type, street, city, postcode, country, lat, lng, region_id)
     VALUES ('16 Auberge de Poil, Poil', 'place', 'Auberge de Poil', 'Poil', '58170', 'FR',
             46.868, 4.07, 'europe-france-bourgogne')`,
  ).run();
  // An address whose *street* contains the query must not create a locality.
  add('Auxerre', 'Rue de Jouy', 47.79, 3.57, 'europe-france-bourgogne');
  return db;
}

beforeEach(() => {
  mockHolder.db = createDb();
});

describe('searchLocalLocalities', () => {
  it('finds Jouy-en-Josas from a partial, hyphen-less query far from the user', async () => {
    const hits = await searchLocalLocalities('Jouy en j', BOURGOGNE_USER);

    expect(hits.map((h) => h.name)).toEqual(['Jouy-en-Josas']);
    // Case variants of the same commune are one locality.
    expect(hits[0].addressCount).toBeGreaterThanOrEqual(4);
    expect(hits[0].lat).toBeCloseTo(48.765, 1);
    expect(hits[0].lng).toBeCloseTo(2.165, 1);
    expect(hits[0].regionId).toBe('fr-paris');
  });

  it('ignores accents and matches on the commune, not the street', async () => {
    const hits = await searchLocalLocalities('saint remy', BOURGOGNE_USER);
    expect(hits.map((h) => h.name)).toEqual(['Saint-Rémy']);

    const jouy = await searchLocalLocalities('jouy', BOURGOGNE_USER, 10);
    expect(jouy.map((h) => h.name)).not.toContain('Auxerre');
  });

  it('ranks the exact name, then nearer localities, first', async () => {
    const hits = await searchLocalLocalities('jouy', BOURGOGNE_USER, 10);
    expect(hits[0].name).toBe('Jouy');
    expect(hits.map((h) => normalizeLocalityName(h.name))).toEqual(
      expect.arrayContaining(['jouy en josas', 'jouy le moutier']),
    );
  });

  it('finds a village known only through a place row', async () => {
    const hits = await searchLocalLocalities('poil', BOURGOGNE_USER);
    expect(hits.map((h) => h.name)).toEqual(['Poil']);
    expect(hits[0].lat).toBeCloseTo(46.868, 2);
  });

  it('returns nothing for a query under three characters', async () => {
    expect(await searchLocalLocalities('jo', BOURGOGNE_USER)).toEqual([]);
  });

  it('returns nothing, without throwing, when the index is unavailable', async () => {
    mockHolder.db = null;
    expect(await searchLocalLocalities('jouy en josas', BOURGOGNE_USER)).toEqual([]);
  });
});

describe('place nodes from the address pack (type city)', () => {
  beforeEach(() => {
    const insert = mockHolder.db!.prepare(
      `INSERT INTO geocoding_data (text, type, city, postcode, country, lat, lng, region_id)
       VALUES (?, 'city', ?, ?, 'FR', ?, ?, 'europe-france-bourgogne')`,
    );
    // Values from the real Bourgogne build (osm-to-geocoding-sqlite.py + La Poste).
    insert.run('Poil', 'Poil', '58170', 46.867, 4.073);
    insert.run('Luzy', 'Luzy', '58170', 46.79, 3.971);
    insert.run('Millay', 'Millay', '58170', 46.842, 4.001);
    insert.run('Chiddes', 'Chiddes', '58170', 46.861, 3.942);
    insert.run('Chiddes', 'Chiddes', '71220', 46.457, 4.514);
    // A hamlet: searchable by name, no inferred postcode.
    insert.run('Les Granges', 'Les Granges', null, 46.85, 4.0);
  });

  it('uses the place node centre instead of the address centroid', async () => {
    const hits = await searchLocalLocalities('poil', BOURGOGNE_USER);
    expect(hits.map((h) => h.name)).toEqual(['Poil']);
    expect(hits[0].lat).toBeCloseTo(46.867, 3);
    expect(hits[0].postcode).toBe('58170');
  });

  it('keeps homonyms in different départements apart, nearest first', async () => {
    const hits = await searchLocalLocalities('chiddes', BOURGOGNE_USER, 10);
    expect(hits.map((h) => h.postcode)).toEqual(['58170', '71220']);
  });

  it('finds a village with no addresses at all', async () => {
    const hits = await searchLocalLocalities('les granges', BOURGOGNE_USER);
    expect(hits.map((h) => h.name)).toEqual(['Les Granges']);
  });

  it('lists every commune of a postcode, nearest first', async () => {
    const hits = await searchLocalLocalities('58170', { lat: 46.79, lng: 3.97 });
    expect(hits.map((h) => h.name)).toEqual(['Luzy', 'Millay', 'Chiddes', 'Poil']);
  });

  it('answers nothing for an unknown postcode', async () => {
    expect(await searchLocalLocalities('99999', BOURGOGNE_USER)).toEqual([]);
  });
});
