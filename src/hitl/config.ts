import type { StateStore } from './types.js';

let configuredStore: StateStore | null = null;

export function configureHitl(store: StateStore): void {
  configuredStore = store;
}

export function getConfiguredStore(): StateStore | null {
  return configuredStore;
}

/** Clears the default store (e.g. tests, dev hot-reload). */
export function resetConfiguredStore(): void {
  configuredStore = null;
}
