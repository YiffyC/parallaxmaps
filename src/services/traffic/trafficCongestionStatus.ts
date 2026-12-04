/**
 * URL template of the congestion-only traffic tiles, once the local tile
 * server has registered them. Dependency-free so the CarPlay manager can read
 * it without loading the native tile-server module.
 */
let template: string | null = null;
const listeners = new Set<() => void>();

export function setTrafficCongestionTemplate(value: string | null): void {
  if (value === template) return;
  template = value;
  for (const listener of listeners) listener();
}

export function getTrafficCongestionTemplate(): string | null {
  return template;
}

export function subscribeTrafficCongestionTemplate(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
