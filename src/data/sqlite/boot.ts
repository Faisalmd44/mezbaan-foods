// Android wiring for the SQLite mirror. The flow itself is in importFlow.ts.
import { registerPlugin } from '@capacitor/core';
import { kv, onStorageWrite } from '../persistence';
import { exportAppDataJSON } from '../storage';
import { createNativeSqliteDriver, isNativeSqliteAvailable } from './driver';
import { runSqliteBoot, type MirrorStatus } from './importFlow';

export type { MirrorStatus } from './importFlow';

interface BackupPluginApi {
  exportBackup(opts: { filename: string; content: string }): Promise<{ success: boolean; path: string }>;
}
const BackupPlugin = registerPlugin<BackupPluginApi>('BackupPlugin');

let bootPromise: Promise<MirrorStatus> | null = null;

/** Starts the mirror once per app session. Safe to call in the browser (does nothing). */
export function startSqliteMirror(): Promise<MirrorStatus> {
  if (bootPromise) return bootPromise;
  if (!isNativeSqliteAvailable()) return (bootPromise = Promise.resolve({ state: 'unavailable' }));
  bootPromise = runSqliteBoot({
    driver: createNativeSqliteDriver(),
    source: { getItem: (k) => kv.getItem(k), keys: () => kv.keys() },
    subscribe: (listener) => onStorageWrite((key) => listener(key)),
    saveFile: async (filename, content) => (await BackupPlugin.exportBackup({ filename, content })).path,
    exportBackup: exportAppDataJSON
  }).catch((e) => ({ state: 'failed', reason: String(e?.message || e) }) as MirrorStatus);
  return bootPromise;
}
