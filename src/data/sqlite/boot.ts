// Android wiring for the SQLite mirror and read switch.
// The flows themselves are in importFlow.ts and readSwitch.ts (tested with node:sqlite).
import { registerPlugin } from '@capacitor/core';
import { kv, onStorageWrite, setStorageAdapter, browserStorageAdapter } from '../persistence';
import { exportAppDataJSON } from '../storage';
import { createNativeSqliteDriver, isNativeSqliteAvailable } from './driver';
import { runSqliteBoot, type MirrorStatus } from './importFlow';
import { runReadSwitch, type ReadSwitchReport } from './readSwitch';

export type { MirrorStatus } from './importFlow';

export interface SqliteStartResult {
  mirror: MirrorStatus;
  /** Present when the mirror is running; ok = reads now come from SQLite. */
  reads?: ReadSwitchReport;
}

interface BackupPluginApi {
  exportBackup(opts: { filename: string; content: string }): Promise<{ success: boolean; path: string }>;
}
const BackupPlugin = registerPlugin<BackupPluginApi>('BackupPlugin');
const saveFile = async (filename: string, content: string) => (await BackupPlugin.exportBackup({ filename, content })).path;

let bootPromise: Promise<SqliteStartResult> | null = null;

/** Starts the mirror, then switches reads to SQLite. Once per app session; does nothing in the browser. */
export function startSqliteMirror(): Promise<SqliteStartResult> {
  if (bootPromise) return bootPromise;
  if (!isNativeSqliteAvailable()) return (bootPromise = Promise.resolve({ mirror: { state: 'unavailable' } }));
  bootPromise = (async (): Promise<SqliteStartResult> => {
    const mirror = await runSqliteBoot({
      driver: createNativeSqliteDriver(),
      source: { getItem: (k) => kv.getItem(k), keys: () => kv.keys() },
      subscribe: (listener) => onStorageWrite((key) => listener(key)),
      saveFile,
      exportBackup: exportAppDataJSON
    });
    if (mirror.state !== 'verified' && mirror.state !== 'imported') return { mirror };
    const reads = await runReadSwitch({
      mirror: mirror.mirror,
      backing: browserStorageAdapter,
      setAdapter: (a) => setStorageAdapter(a),
      subscribe: (listener) => onStorageWrite((key) => listener(key)),
      saveFile
    });
    return { mirror, reads };
  })().catch((e) => ({ mirror: { state: 'failed', reason: String(e?.message || e) } as MirrorStatus }));
  return bootPromise;
}
