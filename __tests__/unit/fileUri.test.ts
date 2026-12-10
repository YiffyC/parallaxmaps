import { toFilePath, toFileUri, sqliteFileLocation } from '../../src/utils/fileUri';

describe('toFileUri', () => {
  it('adds the scheme to a filesystem path', () => {
    expect(toFileUri('/var/mobile/Documents/dashcam/a.mp4')).toBe(
      'file:///var/mobile/Documents/dashcam/a.mp4',
    );
  });

  it('leaves an existing URI untouched', () => {
    expect(toFileUri('file:///var/mobile/Documents/dashcam/a.mp4')).toBe(
      'file:///var/mobile/Documents/dashcam/a.mp4',
    );
  });
});

describe('toFilePath', () => {
  it('strips the scheme for native file APIs', () => {
    expect(toFilePath('file:///var/mobile/Documents/dashcam/a.mp4')).toBe(
      '/var/mobile/Documents/dashcam/a.mp4',
    );
  });

  it('leaves a plain path untouched', () => {
    expect(toFilePath('/var/mobile/Documents/dashcam/a.mp4')).toBe(
      '/var/mobile/Documents/dashcam/a.mp4',
    );
  });

  it('decodes percent-encoded path segments', () => {
    expect(toFilePath('file:///var/mobile/My%20Drive/a.mp4')).toBe('/var/mobile/My Drive/a.mp4');
  });
});

describe('sqliteFileLocation', () => {
  it('splits a pack URI into the name and directory openDatabaseAsync joins', () => {
    // Passing the URI as the name made expo-sqlite open
    // `Documents/SQLite/file:/var/...`, an empty database, so packs imported nothing.
    expect(
      sqliteFileLocation('file:///var/mobile/Documents/regions/europe-france-centre/search.sqlite'),
    ).toEqual({
      name: 'search.sqlite',
      directory: '/var/mobile/Documents/regions/europe-france-centre',
    });
  });

  it('accepts a plain path and decodes escaped characters', () => {
    expect(sqliteFileLocation('file:///tmp/My%20Docs/geocoding-data.sqlite')).toEqual({
      name: 'geocoding-data.sqlite',
      directory: '/tmp/My Docs',
    });
    expect(sqliteFileLocation('/a/b.db')).toEqual({ name: 'b.db', directory: '/a' });
  });

  it('rejects a bare name, which would land in the default folder', () => {
    expect(() => sqliteFileLocation('search.sqlite')).toThrow('not an absolute database path');
  });
});
