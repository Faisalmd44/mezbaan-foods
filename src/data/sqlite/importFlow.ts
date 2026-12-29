// Starts the SQLite mirror on Android (no-op in the browser).
//
// First launch of this version:
//   1. Full JSON backup → Downloads/Mezbaan_PreSQLite_Backup_<time>.json
//      (if this fails, the import does not run).
//   2. One-transaction import of every business key.
//   3. Verification (exact rebuild + row counts + paise totals).
//   4. Report → Downloads/Mezbaan_SQLite_Import_Report_<time>.json
//   5. Verified → live mirroring starts. Failed → app keeps working on
//      localStorage as before; retried on the next launch (max 3 attempts).
// Later launches: checkAndRepair(), then live mirroring.
//
// localStorage is never modified or deleted by any of this.
import type { SqlDriver } from './driver';
import { SqliteMirror, type KeySource, type VerifyReport } from './mirror';
import { SCHEMA_VERSION } from './schema';

export const DB_NAME = 'mezbaan.db';
export const MAX_IMPORT_ATTEMPTS = 3;

export type MirrorStatus =
  | { state: 'unavailable' }
  | { state: 'verified'; mirror: SqliteMirror; repaired: string[] }
  | { state: 'imported'; mirror: SqliteMirror; report: ImportReport }
  | { state: 'failed'; report?: ImportReport; reason: string }
  | { state: 'gave-up'; attempts: number };

export interface ImportReport {
  ok: boolean;
  attempt: number;
  schemaVersion: number;
  startedAt: string;
  durationMs: number;
  backupFile?: string;
  error?: string;
  verify?: VerifyReport;
}

export interface BootDeps {
  driver: SqlDriver;
  source: KeySource;
  subscribe: (listener: (key: string) => void) => () => void;
  saveFile: (filename: string, content: string) => Promise<string>;
  exportBackup: () => string;
  now?: () => Date;
  log?: Pick<Console, 'info' | 'warn' | 'error'>;
}

function stamp(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

export async function runSqliteBoot(deps: BootDeps): Promise<MirrorStatus> {
  const log = deps.log ?? console;
  const now = deps.now ?? (() => new Date());
  await deps.driver.open(DB_NAME);
  const mirror = new SqliteMirror(deps.driver, deps.source, undefined, log);
  // Subscribe first: writes during import/repair are queued and applied after.
  const unsubscribe = deps.subscribe((key) => mirror.notifyWrite(key));

  try {
    await mirror.migrate();

    if ((await mirror.getMeta('import_status')) === 'verified') {
      const { repaired, removed } = await mirror.checkAndRepair();
      if (repaired.length || removed.length) {
        log.warn('[sqlite] repaired out-of-date keys', repaired, removed);
        await mirror.logEvent('repair', true, { repaired, removed });
      }
      mirror.start();
      return { state: 'verified', mirror, repaired };
    }

    const attempts = Number(await mirror.getMeta('import_attempts')) || 0;
    if (attempts >= MAX_IMPORT_ATTEMPTS) {
      unsubscribe();
      return { state: 'gave-up', attempts };
    }
    const attempt = attempts + 1;
    await mirror.setMeta('import_attempts', String(attempt));

    const started = now();
    const report: ImportReport = { ok: false, attempt, schemaVersion: SCHEMA_VERSION, startedAt: started.toISOString(), durationMs: 0 };

    try {
      report.backupFile = await deps.saveFile(`Mezbaan_PreSQLite_Backup_${stamp(started)}.json`, deps.exportBackup());
    } catch (e: any) {
      unsubscribe();
      const reason = `backup before import failed: ${e?.message || e}`;
      log.error('[sqlite]', reason);
      await mirror.logEvent('import', false, { ...report, error: reason });
      return { state: 'failed', reason };
    }

    try {
      const snaps = await mirror.importAll();
      report.verify = await mirror.verify(snaps);
      report.ok = report.verify.ok;
    } catch (e: any) {
      report.error = String(e?.message || e);
    }
    report.durationMs = now().getTime() - started.getTime();

    await mirror.logEvent('import', report.ok, report);
    try {
      await deps.saveFile(`Mezbaan_SQLite_Import_Report_${stamp(started)}.json`, JSON.stringify(report, null, 2));
    } catch (e) {
      log.warn('[sqlite] could not save import report file', e);
    }

    if (!report.ok) {
      unsubscribe();
      return { state: 'failed', report, reason: report.error || report.verify?.problems.join('; ') || 'verification failed' };
    }
    await mirror.setMeta('import_status', 'verified');
    await mirror.setMeta('verified_at', new Date().toISOString());
    mirror.start();
    return { state: 'imported', mirror, report };
  } catch (e: any) {
    unsubscribe();
    log.error('[sqlite] mirror start failed', e);
    return { state: 'failed', reason: String(e?.message || e) };
  }
}

