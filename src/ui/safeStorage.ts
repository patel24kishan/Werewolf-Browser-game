/**
 * Browser storage that never throws: `null` when there is no window (the static
 * prerender) or the browser blocks storage (private mode, disabled cookies).
 * Reads and writes on the returned object can still throw, so callers keep
 * their own try/catch around them.
 */
export type StorageKind = 'session' | 'local';

/** `window.sessionStorage` or `window.localStorage`, or `null` when unavailable. */
export function safeStorage(kind: StorageKind): Storage | null {
  try {
    return (kind === 'session' ? window.sessionStorage : window.localStorage) ?? null;
  } catch {
    return null;
  }
}
