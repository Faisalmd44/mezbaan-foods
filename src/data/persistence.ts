// The ONLY module that touches browser storage.
//
// Every read and write of app data goes through `kv`. Phase 2a backs it with
// localStorage (same behavior as before). Phase 2b adds a SQLite mirror by
// subscribing to writes with `onStorageWrite`, without changing callers.

export interface StorageAdapter {
  getItem(key: string): string | null;
  /** Must throw on failure (e.g. storage full) so callers can roll back. */
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
  /** All stored keys (used by the SQLite importer). */
  keys?(): string[];
}

/** Default adapter: the WebView's localStorage. Looked up on each call. */
export const browserStorageAdapter: StorageAdapter = {
  getItem(key) {
    try {
      return globalThis.localStorage ? globalThis.localStorage.getItem(key) : null;
    } catch {
      return null;
    }
  },
  setItem(key, value) {
    globalThis.localStorage.setItem(key, value);
  },
  removeItem(key) {
    globalThis.localStorage?.removeItem(key);
  },
  keys() {
    const ls = globalThis.localStorage;
    if (!ls) return [];
    const out: string[] = [];
    for (let i = 0; i < ls.length; i++) {
      const k = ls.key(i);
      if (k !== null) out.push(k);
    }
    return out;
  }
};

let adapter: StorageAdapter = browserStorageAdapter;

export type StorageWriteListener = (key: string, value: string | null) => void;
const writeListeners = new Set<StorageWriteListener>();

/** Replaces the storage backend. Returns the previous one. */
export function setStorageAdapter(next: StorageAdapter): StorageAdapter {
  const prev = adapter;
  adapter = next;
  return prev;
}

/**
 * Called after every successful write (value) or removal (null).
 * Listener errors are logged and never break the write.
 * Returns an unsubscribe function.
 */
export function onStorageWrite(listener: StorageWriteListener): () => void {
  writeListeners.add(listener);
  return () => writeListeners.delete(listener);
}

function notify(key: string, value: string | null): void {
  for (const l of writeListeners) {
    try {
      l(key, value);
    } catch (e) {
      console.error('[persistence] write listener failed', e);
    }
  }
}

export const kv = {
  getItem(key: string): string | null {
    return adapter.getItem(key);
  },
  setItem(key: string, value: string): void {
    adapter.setItem(key, value);
    notify(key, value);
  },
  removeItem(key: string): void {
    adapter.removeItem(key);
    notify(key, null);
  },
  keys(): string[] {
    return adapter.keys ? adapter.keys() : [];
  }
};

/** Parses JSON stored at `key`; returns `fallback` if missing or unreadable. */
export function readJson<T>(key: string, fallback: T): T {
  const raw = kv.getItem(key);
  if (raw === null) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function writeJson(key: string, value: unknown): void {
  kv.setItem(key, JSON.stringify(value));
}
