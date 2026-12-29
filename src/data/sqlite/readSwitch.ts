// Phase 2d: SQLite is the main store for business data.
//
// - Reads: business keys come from memory, loaded from SQLite at startup
//   (before the first screen is shown).
// - Writes: memory → SQLite (via the mirror, one transaction per batch).
//   A copy also goes to localStorage while it fits. If it does not fit, the
//   write still succeeds; the key is marked "stale" in localStorage
//   (KEYS.LS_STALE_MARKER) and in SQLite (docs.ls_copy), so the old copy is
//   never mistaken for current data.
// - Device preferences stay in localStorage only.
import { isBusinessKey, KEYS } from '../keys';
import type { StorageAdapter } from '../persistence';
import { canonicalJson } from './mapping';
import type { SqliteMirror } from './mirror';

type Log = Pick<Console, 'info' | 'warn' | 'error'>;

export class SqlitePrimaryAdapter implements StorageAdapter {
  /** Business keys whose localStorage copy is older than SQLite. */
  readonly lsStale: Set<string>;

  constructor(
    private readonly mem: Map<string, string>,
    private readonly backing: StorageAdapter,
    lsStale: Iterable<string> = [],
    private readonly log: Log = console
  ) {
    this.lsStale = new Set(lsStale);
  }

  readonly isLsStale = (key: string): boolean => this.lsStale.has(key);

  getItem(key: string): string | null {
    if (!isBusinessKey(key)) return this.backing.getItem(key);
    return this.mem.has(key) ? (this.mem.get(key) as string) : null;
  }

  setItem(key: string, value: string): void {
    if (!isBusinessKey(key)) {
      this.backing.setItem(key, value); // device prefs: unchanged behavior (may throw)
      return;
    }
    this.mem.set(key, value);
    this.copyToLocalStorage(key, value);
  }

  removeItem(key: string): void {
    if (!isBusinessKey(key)) {
      this.backing.removeItem(key);
      return;
    }
    this.mem.delete(key);
    try {
      this.backing.removeItem(key);
    } catch {
      // ignore: SQLite is the main store
    }
    if (this.lsStale.delete(key)) this.writeMarker();
  }

  keys(): string[] {
    const other = (this.backing.keys ? this.backing.keys() : []).filter((k) => !isBusinessKey(k));
    return [...this.mem.keys(), ...other];
  }

  /** Tries again to copy stale keys to localStorage. Returns the keys that now fit. */
  refreshStaleCopies(): string[] {
    const fixed: string[] = [];
    for (const key of [...this.lsStale]) {
      const value = this.mem.get(key);
      if (value === undefined) {
        this.lsStale.delete(key);
        fixed.push(key);
        continue;
      }
      try {
        this.backing.setItem(key, value);
        this.lsStale.delete(key);
        fixed.push(key);
      } catch {
        // still does not fit
      }
    }
    this.writeMarker();
    return fixed;
  }

  private copyToLocalStorage(key: string, value: string): void {
    try {
      this.backing.setItem(key, value);
      if (this.lsStale.delete(key)) this.writeMarker();
    } catch (e) {
      const wasStale = this.lsStale.has(key);
      this.lsStale.add(key);
      if (!this.writeMarker()) {
        // Not even room for the small marker: drop this key's old copy to make room,
        // so an old copy can never be read as current.
        try {
          this.backing.removeItem(key);
        } catch {
          // ignore
        }
        this.writeMarker();
      }
      if (!wasStale) this.log.warn(`[sqlite] browser-storage copy of ${key} no longer fits; SQLite keeps the data`, e);
    }
  }

  private writeMarker(): boolean {
    try {
      if (this.lsStale.size) this.backing.setItem(KEYS.LS_STALE_MARKER, JSON.stringify([...this.lsStale].sort()));
      else this.backing.removeItem(KEYS.LS_STALE_MARKER);
      return true;
    } catch {
      return false;
    }
  }
}

export interface ReadSwitchReport {
  ok: boolean;
  mode: 'sqlite-main';
  at: string;
  keysLoaded: number;
  loadMs: number;
  /** Keys written by the app while loading; their newest value was taken. */
  updatedDuringLoad: string[];
  mismatches: string[];
  /** Keys whose localStorage copy is older than SQLite (did not fit). */
  lsStale: string[];
  error?: string;
}

export interface ReadSwitchDeps {
  mirror: SqliteMirror;
  backing: StorageAdapter;
  setAdapter: (a: StorageAdapter) => void;
  subscribe: (listener: (key: string) => void) => () => void;
  saveFile?: (filename: string, content: string) => Promise<string>;
  now?: () => Date;
  log?: Log;
}

function stamp(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

function sameValue(local: string | null, fromSqlite: string | undefined): boolean {
  if (local === null) return fromSqlite === undefined;
  if (fromSqlite === undefined) return false;
  if (local === fromSqlite) return true;
  const canon = canonicalJson(local);
  return canon !== null && canon === fromSqlite;
}

export async function runReadSwitch(deps: ReadSwitchDeps): Promise<ReadSwitchReport> {
  const log = deps.log ?? console;
  const now = deps.now ?? (() => new Date());
  const started = now();
  const writtenDuringLoad = new Set<string>();
  const unsubscribe = deps.subscribe((key) => writtenDuringLoad.add(key));
  const report: ReadSwitchReport = {
    ok: false, mode: 'sqlite-main', at: started.toISOString(), keysLoaded: 0, loadMs: 0,
    updatedDuringLoad: [], mismatches: [], lsStale: []
  };

  // Hold mirror writes while loading so SQLite does not change under us.
  deps.mirror.pause();
  try {
    await deps.mirror.flush();
    const { values: loaded, lsStale } = await deps.mirror.loadAllDocs();
    const mem = new Map(loaded);
    report.loadMs = now().getTime() - started.getTime();
    report.keysLoaded = mem.size;
    report.lsStale = [...lsStale].sort();

    // From here to setAdapter() is synchronous: no app write can happen in between.
    const keys = new Set<string>([...mem.keys(), ...(deps.backing.keys ? deps.backing.keys() : []).filter(isBusinessKey)]);
    for (const key of keys) {
      if (lsStale.has(key)) continue; // SQLite is newer by design
      const local = deps.backing.getItem(key);
      if (sameValue(local, mem.get(key))) continue;
      if (writtenDuringLoad.has(key)) {
        // Newer write since loading began; localStorage has it (it was written first).
        if (local === null) mem.delete(key);
        else mem.set(key, local);
        report.updatedDuringLoad.push(key);
      } else {
        report.mismatches.push(key);
      }
    }
    if (report.mismatches.length === 0) {
      const adapter = new SqlitePrimaryAdapter(mem, deps.backing, lsStale, log);
      deps.setAdapter(adapter);
      deps.mirror.setLsStaleProvider(adapter.isLsStale);
      deps.mirror.setStateFromLoaded(loaded); // what SQLite holds; queued writes diff against it
      for (const key of report.updatedDuringLoad) deps.mirror.notifyWrite(key);
      // Copies that did not fit before may fit now; update their flags in SQLite.
      for (const key of adapter.refreshStaleCopies()) deps.mirror.notifyWrite(key);
      report.lsStale = [...adapter.lsStale].sort();
      report.ok = true;
    }
  } catch (e: any) {
    report.error = String(e?.message || e);
  } finally {
    unsubscribe();
    deps.mirror.resume();
  }

  await deps.mirror.logEvent('read-switch', report.ok, report);
  // One report file per outcome (first success, first failure) for the SQLite-main mode.
  const flag = report.ok ? 'read_switch_v2_reported_ok' : 'read_switch_v2_reported_fail';
  try {
    if (deps.saveFile && (await deps.mirror.getMeta(flag)) !== '1') {
      await deps.saveFile(`Mezbaan_SQLite_Read_Switch_Report_${stamp(started)}.json`, JSON.stringify(report, null, 2));
      await deps.mirror.setMeta(flag, '1');
    }
  } catch (e) {
    log.warn('[sqlite] could not save read-switch report', e);
  }
  if (!report.ok) log.error('[sqlite] could not switch to SQLite this session', report.error || report.mismatches);
  return report;
}

/**
 * Whether the app may start on plain localStorage when SQLite could not be
 * used this launch. Only safe if no business key has an older localStorage
 * copy (marker absent and no stale keys reported).
 */
export function canStartOnLocalStorage(markerValue: string | null, reportedStale: string[] = []): boolean {
  if (reportedStale.length) return false;
  if (markerValue === null) return true;
  try {
    const list = JSON.parse(markerValue);
    return Array.isArray(list) && list.length === 0;
  } catch {
    return false;
  }
}
