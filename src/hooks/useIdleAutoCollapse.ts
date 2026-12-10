import { useCallback, useEffect, useState } from 'react';

/**
 * Calls `onCollapse` once `delayMs` pass with `enabled` true and no
 * `noteInteraction()` call. Used to fold the idle search sheet while driving.
 * Disabling (searching, keyboard up, already folded) cancels the pending call;
 * re-enabling starts a full delay again.
 */
export function useIdleAutoCollapse(
  enabled: boolean,
  onCollapse: () => void,
  delayMs: number,
): () => void {
  const [tick, setTick] = useState(0);
  const noteInteraction = useCallback(() => setTick((n) => n + 1), []);

  useEffect(() => {
    if (!enabled) return;
    const timer = setTimeout(onCollapse, delayMs);
    return () => clearTimeout(timer);
  }, [enabled, onCollapse, delayMs, tick]);

  return noteInteraction;
}
