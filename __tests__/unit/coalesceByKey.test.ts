import { createCoalescer } from '../../src/utils/coalesceByKey';

function deferred() {
  let resolve!: () => void;
  let reject!: (e: Error) => void;
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('createCoalescer', () => {
  it('runs one task per key and lets later callers join it', async () => {
    const c = createCoalescer<number>();
    const gate = deferred();
    const task = jest.fn(() => gate.promise);

    const first = c.run('bourgogne', undefined, task);
    const second = c.run('bourgogne', undefined, task);

    expect(first.joined).toBe(false);
    expect(second.joined).toBe(true);
    expect(second.promise).toBe(first.promise);
    expect(c.isRunning('bourgogne')).toBe(true);

    gate.resolve();
    await first.promise;
    expect(task).toHaveBeenCalledTimes(1);
    expect(c.isRunning('bourgogne')).toBe(false);
  });

  it('sends progress to every caller, including one that joined late', async () => {
    const c = createCoalescer<number>();
    const gate = deferred();
    let emit!: (n: number) => void;
    const early = jest.fn();
    const late = jest.fn();

    const { promise } = c.run('bourgogne', early, (e) => {
      emit = e;
      return gate.promise;
    });
    await Promise.resolve();
    emit(10);
    c.run('bourgogne', late, jest.fn());
    emit(60);
    gate.resolve();
    await promise;

    expect(early.mock.calls.map(([n]) => n)).toEqual([10, 60]);
    expect(late.mock.calls.map(([n]) => n)).toEqual([60]);
  });

  it('keeps different keys independent', () => {
    const c = createCoalescer<number>();
    const task = jest.fn(() => new Promise<void>(() => {}));
    expect(c.run('bourgogne', undefined, task).joined).toBe(false);
    expect(c.run('fr-paris', undefined, task).joined).toBe(false);
  });

  it('frees the key after a failure so a retry starts afresh', async () => {
    const c = createCoalescer<number>();
    const failing = c.run('bourgogne', undefined, () => Promise.reject(new Error('network')));
    await expect(failing.promise).rejects.toThrow('network');
    expect(c.isRunning('bourgogne')).toBe(false);

    const retry = c.run('bourgogne', undefined, () => Promise.resolve());
    expect(retry.joined).toBe(false);
    await retry.promise;
  });

  it('turns a synchronous throw into a rejection and frees the key', async () => {
    const c = createCoalescer<number>();
    const { promise } = c.run('bourgogne', undefined, () => {
      throw new Error('boom');
    });
    await expect(promise).rejects.toThrow('boom');
    expect(c.isRunning('bourgogne')).toBe(false);
  });
});
