// Android wiring for SQLite as the main store (Phase 2d).
// The flows themselves are in importFlow.ts and readSwitch.ts (tested with node:sqlite).
//
// Runs BEFORE the first screen is shown, so the app never shows or edits an
// out-of-date copy. Outcomes:
//   ready    → reads/writes use SQLite (localStorage copy while it fits)
//   fallback → SQLite not usable this launch, but localStorage is fully up to
//              date, so the app starts on it exactly as before Phase 2
//   blocked  → SQLite not usable AND localStorage is known to be older for
//              some data: starting would show/overwrite old data, so we stop
import { registerPlugin } from '@capacitor/core';
import { kv, onStorageWrite, setStorageAdapter, browserStorageAdapter } from '../persistence';
import { KEYS } from '../keys';
import { exportAppDataJSON } from '../storage';
import { createNativeSqliteDriver, isNativeSqliteAvailable } from './driver';
import { runSqliteBoot, type MirrorStatus } from './importFlow';
import { canStartOnLocalStorage, runReadSwitch, type ReadSwitchReport } from './readSwitch';

export type { MirrorStatus } from './importFlow';

export const START_TIMEOUT_MS = 10_000;

export interface SqliteStartResult {
  outcome: 'ready' | 'fallback' | 'blocked' | 'browser';
  mirror?: MirrorStatus;
  reads?: ReadSwitchReport;
  reason?: string;
}

interface BackupPluginApi {
  exportBackup(opts: { filename: string; content: string }): Promise<{ success: boolean; path: string }>;
}
const BackupPlugin = registerPlugin<BackupPluginApi>('BackupPlugin');
const saveFile = async (filename: string, content: string) => (await BackupPlugin.exportBackup({ filename, content })).path;

let startPromise: Promise<SqliteStartResult> | null = null;

/** Opens SQLite and switches the app to it. Once per app session; resolves immediately in the browser. */
export function startSqliteStore(timeoutMs = START_TIMEOUT_MS): Promise<SqliteStartResult> {
  if (startPromise) return startPromise;
  if (!isNativeSqliteAvailable()) return (startPromise = Promise.resolve({ outcome: 'browser' }));

  let timedOut = false;
  const decideWithoutSqlite = (reason: string, extra: Partial<SqliteStartResult> = {}): SqliteStartResult =>
    canStartOnLocalStorage(kv.getItem(KEYS.LS_STALE_MARKER), extra.reads?.lsStale)
      ? { outcome: 'fallback', reason, ...extra }
      : { outcome: 'blocked', reason, ...extra };

  const run = (async (): Promise<SqliteStartResult> => {
    const mirror = await runSqliteBoot({
      driver: createNativeSqliteDriver(),
      source: { getItem: (k) => kv.getItem(k), keys: () => kv.keys() },
      subscribe: (listener) => onStorageWrite((key) => listener(key)),
      saveFile,
      exportBackup: exportAppDataJSON
    });
    if (mirror.state !== 'verified' && mirror.state !== 'imported') {
      return decideWithoutSqlite(`SQLite not ready (${mirror.state}${'reason' in mirror ? ': ' + mirror.reason : ''})`, { mirror });
    }
    // If the app already started on localStorage because this took too long,
    // do not switch underneath it; the mirror keeps copying, next launch switches.
    if (timedOut) return { outcome: 'fallback', mirror, reason: 'timed out' };
    const reads = await runReadSwitch({
      mirror: mirror.mirror,
      backing: browserStorageAdapter,
      setAdapter: (a) => setStorageAdapter(a),
      subscribe: (listener) => onStorageWrite((key) => listener(key)),
      saveFile
    });
    if (!reads.ok) return decideWithoutSqlite(reads.error || `mismatch: ${reads.mismatches.join(', ')}`, { mirror, reads });
    return { outcome: 'ready', mirror, reads };
  })().catch((e) => decideWithoutSqlite(String(e?.message || e)));

  const timeout = new Promise<SqliteStartResult>((resolve) =>
    setTimeout(() => {
      timedOut = true;
      resolve(decideWithoutSqlite(`SQLite did not open within ${Math.round(timeoutMs / 1000)} s`));
    }, timeoutMs)
  );

  startPromise = Promise.race([run, timeout]);
  return startPromise;
}
