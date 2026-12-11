/**
 * Run at most one task per key at a time; later callers join the running one.
 *
 * Each caller may pass a listener: every listener of a key receives the
 * events the running task emits, so a caller that joined late still sees the
 * progress of the work it is waiting on.
 */
export interface Coalescer<E> {
  /**
   * Start `task` for `key`, or join the task already running for it. `emit`
   * fans events out to every listener of the key.
   */
  run(
    key: string,
    listener: ((event: E) => void) | undefined,
    task: (emit: (event: E) => void) => Promise<void>,
  ): {
    promise: Promise<void>;
    joined: boolean;
  };
  isRunning(key: string): boolean;
}

export function createCoalescer<E>(): Coalescer<E> {
  const running = new Map<string, { promise: Promise<void>; listeners: Set<(event: E) => void> }>();
  return {
    run(key, listener, task) {
      const current = running.get(key);
      if (current) {
        if (listener) current.listeners.add(listener);
        return { promise: current.promise, joined: true };
      }
      const listeners = new Set<(event: E) => void>();
      if (listener) listeners.add(listener);
      const emit = (event: E) => {
        for (const l of listeners) l(event);
      };
      // Settle the map before callers observe the outcome, so a retry from a
      // rejection handler starts a fresh task instead of joining the dead one.
      const promise = Promise.resolve()
        .then(() => task(emit))
        .finally(() => {
          running.delete(key);
        });
      running.set(key, { promise, listeners });
      return { promise, joined: false };
    },
    isRunning: (key) => running.has(key),
  };
}
