// Phase 2c: business data is read from SQLite (loaded into memory once per
// launch). Writes still go to localStorage first (safety net), then memory,
// then SQLite via the mirror. Device preferences stay in localStorage.
//
// The switch only happens if every key loaded from SQLite matches
// localStorage. Otherwise reads stay on localStorage for this session.
import { isBusinessKey } from '../keys';
import type { StorageAdapter } from '../persistence';
import { canonicalJson } from './mapping';
import type { SqliteMirror } from './mirror';

/** Reads business keys from memory (loaded from SQLite); writes go to localStorage first. */
export class SqliteBackedAdapter implements StorageAdapter {
  constructor(private readonly mem: Map<string, string>, private readonly backing: StorageAdapter) {}

  getItem(key: string): string | null {
    if (!isBusinessKey(key)) return this.backing.getItem(key);
    return this.mem.has(key) ? (this.mem.get(key) as string) : null;
  }

  setItem(key: string, value: string): void {
    // localStorage first: if it throws (e.g. full), nothing changes and callers can roll back.
    this.backing.setItem(key, value);
    if (isBusinessKey(key)) this.mem.set(key, value);
  }

  removeItem(key: string): void {
    this.backing.removeItem(key);
    this.mem.delete(key);
  }

  keys(): string[] {
    const other = (this.backing.keys ? this.backing.keys() : []).filter((k) => !isBusinessKey(k));
    return [...this.mem.keys(), ...other];
  }
}

export interface ReadSwitchReport {
  ok: boolean;
  at: string;
  keysLoaded: number;
  loadMs: number;
  /** Keys written by the app while loading; their newest value was taken. */
  updatedDuringLoad: string[];
  mismatches: string[];
  error?: string;
}

export interface ReadSwitchDeps {
  mirror: SqliteMirror;
  backing: StorageAdapter;
  setAdapter: (a: StorageAdapter) => void;
  subscribe: (listener: (key: string) => void) => () => void;
  saveFile?: (filename: string, content: string) => Promise<string>;
  now?: () => Date;
  log?: Pick<Console, 'info' | 'warn' | 'error'>;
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
  const report: ReadSwitchReport = { ok: false, at: started.toISOString(), keysLoaded: 0, loadMs: 0, updatedDuringLoad: [], mismatches: [] };

  // Hold mirror writes while loading so SQLite does not change under us.
  deps.mirror.pause();
  try {
    await deps.mirror.flush();
    const mem = await deps.mirror.loadAllDocs();
    report.loadMs = now().getTime() - started.getTime();
    report.keysLoaded = mem.size;

    // From here to setAdapter() is synchronous: no app write can happen in between.
    const keys = new Set<string>([...mem.keys(), ...(deps.backing.keys ? deps.backing.keys() : []).filter(isBusinessKey)]);
    for (const key of keys) {
      const local = deps.backing.getItem(key);
      if (sameValue(local, mem.get(key))) continue;
      if (writtenDuringLoad.has(key)) {
        // Newer write since loading began; localStorage has it (it is written first).
        if (local === null) mem.delete(key);
        else mem.set(key, local);
        report.updatedDuringLoad.push(key);
      } else {
        report.mismatches.push(key);
      }
    }
    if (report.mismatches.length === 0) {
      deps.setAdapter(new SqliteBackedAdapter(mem, deps.backing));
      report.ok = true;
    }
  } catch (e: any) {
    report.error = String(e?.message || e);
  } finally {
    unsubscribe();
    deps.mirror.resume();
  }

  await deps.mirror.logEvent('read-switch', report.ok, report);
  // One report file per outcome (first success, first failure), not every launch.
  const flag = report.ok ? 'read_switch_reported_ok' : 'read_switch_reported_fail';
  try {
    if (deps.saveFile && (await deps.mirror.getMeta(flag)) !== '1') {
      await deps.saveFile(`Mezbaan_SQLite_Read_Switch_Report_${stamp(started)}.json`, JSON.stringify(report, null, 2));
      await deps.mirror.setMeta(flag, '1');
    }
  } catch (e) {
    log.warn('[sqlite] could not save read-switch report', e);
  }
  if (!report.ok) log.error('[sqlite] reads stay on browser storage this session', report.error || report.mismatches);
  return report;
}
