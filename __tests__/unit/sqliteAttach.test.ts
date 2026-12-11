jest.mock('../../src/services/diagnostics/diagnosticsLog', () => ({ logDiagnostic: jest.fn() }));

import { detachWithRetry } from '../../src/services/regions/sqliteAttach';
import { logDiagnostic } from '../../src/services/diagnostics/diagnosticsLog';

describe('detachWithRetry', () => {
  it('detaches on the first try', async () => {
    const db = { runAsync: jest.fn().mockResolvedValue(undefined) };
    await expect(detachWithRetry(db as never, 'geopack_x', 'fr-paris', 3, 0)).resolves.toBe(true);
    expect(db.runAsync).toHaveBeenCalledWith('DETACH DATABASE geopack_x');
  });

  it('retries while the database is locked', async () => {
    const db = {
      runAsync: jest
        .fn()
        .mockRejectedValueOnce(new Error('database geopack_x is locked'))
        .mockResolvedValueOnce(undefined),
    };
    await expect(detachWithRetry(db as never, 'geopack_x', 'fr-paris', 3, 0)).resolves.toBe(true);
    expect(db.runAsync).toHaveBeenCalledTimes(2);
  });

  it('logs and gives up after the last attempt instead of throwing', async () => {
    const db = { runAsync: jest.fn().mockRejectedValue(new Error('locked')) };
    await expect(detachWithRetry(db as never, 'geopack_x', 'fr-paris', 2, 0)).resolves.toBe(false);
    expect(db.runAsync).toHaveBeenCalledTimes(2);
    expect(logDiagnostic).toHaveBeenCalledWith(
      'regions',
      'warn',
      'geocoding detach failed',
      expect.objectContaining({ regionId: 'fr-paris' }),
    );
  });
});
