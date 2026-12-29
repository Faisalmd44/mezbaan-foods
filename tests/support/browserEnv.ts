// Minimal in-memory stand-ins for the browser APIs the storage code uses.
// Import this before importing any app module.

export class MemoryStorage {
  private map = new Map<string, string>();
  /** When set, setItem throws for this key (simulates storage-full errors). */
  failOnKey: string | null = null;
  /** When set, setItem throws if total characters (keys + values) would exceed this. */
  quotaChars: number | null = null;

  usedChars(): number {
    let n = 0;
    for (const [k, v] of this.map) n += k.length + v.length;
    return n;
  }

  get length(): number {
    return this.map.size;
  }
  key(i: number): string | null {
    return Array.from(this.map.keys())[i] ?? null;
  }
  getItem(key: string): string | null {
    return this.map.has(key) ? (this.map.get(key) as string) : null;
  }
  setItem(key: string, value: string): void {
    if (this.failOnKey !== null && key === this.failOnKey) {
      throw new Error(`QuotaExceededError (simulated) for ${key}`);
    }
    if (this.quotaChars !== null) {
      const old = this.map.get(key);
      const next = this.usedChars() - (old === undefined ? 0 : key.length + old.length) + key.length + String(value).length;
      if (next > this.quotaChars) throw new Error(`QuotaExceededError (simulated quota) for ${key}`);
    }
    this.map.set(key, String(value));
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
  clear(): void {
    this.map.clear();
  }
  /**
   * Snapshot of every key/value, for before/after comparisons. The audit log
   * is left out: failed actions are expected to add an entry there.
   */
  dump(): Record<string, string> {
    return Object.fromEntries([...this.map].filter(([k]) => k !== 'mezbaan_audit_log'));
  }

  /** Actions recorded in the audit log. */
  auditActions(): string[] {
    const raw = this.map.get('mezbaan_audit_log');
    return raw ? JSON.parse(raw).map((e: { action: string }) => e.action) : [];
  }
}

export const storage = new MemoryStorage();
export const dispatchedEvents: string[] = [];

const fakeWindow = {
  localStorage: storage,
  dispatchEvent: (ev: { type: string }) => {
    dispatchedEvents.push(ev.type);
    return true;
  },
  addEventListener: () => {},
  removeEventListener: () => {}
};

Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true, writable: true });
Object.defineProperty(globalThis, 'window', { value: fakeWindow, configurable: true, writable: true });

export function resetEnv(): void {
  storage.clear();
  storage.failOnKey = null;
  storage.quotaChars = null;
  dispatchedEvents.length = 0;
}
