const mockDownloadRegion = jest.fn();
jest.mock('../../src/services/regions/downloadService', () => ({
  downloadRegion: (...args: unknown[]) => mockDownloadRegion(...args),
}));
jest.mock('../../src/services/network/networkMode', () => ({
  runUserInitiatedNetwork: (fn: () => Promise<unknown>) => fn(),
}));
jest.mock('../../src/services/database/init', () => ({ getDatabase: jest.fn() }));
jest.mock('expo-file-system/legacy', () => ({ documentDirectory: '/docs/' }));

import {
  clearQueuedDownloads,
  getQueuedDownloadIds,
  queueRegionDownloads,
} from '../../src/services/regions/downloadManager';
import type { Region } from '../../src/models/region';

const region = (id: string) => ({ id, name: id }) as Region;
const flush = () => new Promise((r) => setTimeout(r, 0));

describe('queueRegionDownloads', () => {
  beforeEach(() => mockDownloadRegion.mockReset());

  it('downloads one region at a time, in order, past a failure', async () => {
    const order: string[] = [];
    let inFlight = 0;
    let maxInFlight = 0;
    mockDownloadRegion.mockImplementation(async (r: Region) => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      order.push(r.id);
      await flush();
      inFlight -= 1;
      if (r.id === 'b') throw new Error('HTTP 404');
    });
    const done: Array<[string, unknown]> = [];
    await new Promise<void>((resolve) => {
      queueRegionDownloads([region('a'), region('b'), region('c')], (id, error) => {
        done.push([id, error ? String(error) : null]);
        if (id === 'c') resolve();
      });
    });
    expect(order).toEqual(['a', 'b', 'c']);
    expect(maxInFlight).toBe(1);
    expect(done).toEqual([
      ['a', null],
      ['b', 'Error: HTTP 404'],
      ['c', null],
    ]);
  });

  it('drops waiting regions on clear and skips duplicates', async () => {
    let release: () => void = () => {};
    mockDownloadRegion.mockImplementation(
      () => new Promise<void>((resolve) => (release = resolve)),
    );
    queueRegionDownloads([region('x'), region('y'), region('y'), region('z')]);
    await flush();
    expect(getQueuedDownloadIds()).toEqual(['y', 'z']);
    clearQueuedDownloads(['y']);
    expect(getQueuedDownloadIds()).toEqual(['z']);
    clearQueuedDownloads();
    expect(getQueuedDownloadIds()).toEqual([]);
    release();
    await flush();
    expect(mockDownloadRegion).toHaveBeenCalledTimes(1);
  });
});
