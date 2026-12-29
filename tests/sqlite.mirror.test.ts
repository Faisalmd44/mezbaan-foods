// Phase 2b: SQLite mirror, one-time verified import, dual writes.
import { storage, resetEnv } from './support/browserEnv';
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { NodeSqliteDriver } from './support/nodeSqliteDriver';
import { bill, populateDevice, deps, verifyNow, mirrorOf, count } from './support/sqliteFixtures';
import { kv, setStorageAdapter, browserStorageAdapter } from '../src/data/persistence';
import { KEYS, isBusinessKey } from '../src/data/keys';
import { runSqliteBoot, MAX_IMPORT_ATTEMPTS } from '../src/data/sqlite/importFlow';
import { snapshotDoc } from '../src/data/sqlite/mirror';
import { mapDoc, rebuildDoc } from '../src/data/sqlite/mapping';
import { DOC_SPECS, SPEC_BY_KEY } from '../src/data/sqlite/schema';
import {
  createBillTransaction, createKhataRecoveryBill, deleteBillRecord, exportAppDataJSON, importAppDataJSON, getBills
} from '../src/data/storage';
import { addCustomerKhataTx, deleteCustomerKhataTx, loadCustomerKhata } from '../src/utils/customerKhata';
import { savePurchaseLedger } from '../src/utils/dailyPurchase';
import { saveAttendance } from '../src/data/payroll';
import { setDarkMode } from '../src/data/devicePrefs';

beforeEach(() => {
  resetEnv();
  setStorageAdapter(browserStorageAdapter);
});

// ---------- mapping ----------

test('every mapped key round-trips exactly (duplicates, empty days, legacy shapes, big images)', () => {
  populateDevice();
  for (const spec of DOC_SPECS) {
    const raw = storage.getItem(spec.key);
    if (raw === null) continue;
    const rows = mapDoc(spec, JSON.parse(raw));
    assert.ok(rows, `${spec.key} maps to rows`);
    const sorted = [...rows!].sort((a, b) => a.position - b.position);
    const back = rebuildDoc(spec, sorted.map((r) => ({ raw_json: r.raw, k1: r.k1 ?? null, k2: r.k2 ?? null })));
    assert.equal(JSON.stringify(back), JSON.stringify(JSON.parse(raw)), spec.key);
  }
  const billRows = mapDoc(SPEC_BY_KEY.get(KEYS.BILLS)!, JSON.parse(storage.getItem(KEYS.BILLS)!))!;
  assert.deepEqual(billRows.map((r) => r.rowKey), ['MZB-20261118-0002', 'MZB-20261118-0001', 'MZB-20261118-0001#2', 'OLD-1']);
  assert.deepEqual(billRows.map((r) => r.position), [-4, -3, -2, -1], 'newest-first lists count from the end');
});

test('values that do not fit a table are kept as exact raw text', () => {
  const snap = snapshotDoc(KEYS.BILLS, '{"oops":true}');
  assert.equal(snap.mode, 'raw');
  assert.equal(snap.text, '{"oops":true}');
  assert.equal(snapshotDoc(KEYS.GST_RATE, '5').mode, 'raw');
});

test('voice names (Phase 7a) are business data and are mirrored as exact raw text', () => {
  assert.equal(isBusinessKey(KEYS.MENU_ALIASES), true);
  const text = '{"12":["thanda","ठंडा"]}';
  const snap = snapshotDoc(KEYS.MENU_ALIASES, text);
  assert.equal(snap.mode, 'raw');
  assert.equal(snap.text, text);
});

// ---------- first launch ----------

test('first launch: backup first, then import, verification passes, report saved, localStorage unchanged', async () => {
  populateDevice();
  const before = storage.dump();
  const driver = new NodeSqliteDriver();
  const { d, files } = deps(driver);

  const status = await runSqliteBoot(d);
  assert.equal(status.state, 'imported');
  const report = (status as any).report;
  assert.equal(report.ok, true, JSON.stringify(report.verify?.problems));

  assert.equal(files.length, 2);
  assert.match(files[0].name, /^Mezbaan_PreSQLite_Backup_\d{4}-\d{2}-\d{2}_\d{6}\.json$/);
  assert.equal(JSON.parse(files[0].content).bills.length, 3, 'backup has the (de-duplicated) bills');
  assert.match(files[1].name, /^Mezbaan_SQLite_Import_Report_/);
  const fileReport = JSON.parse(files[1].content);
  assert.equal(fileReport.ok, true);
  assert.equal(fileReport.backupFile, `Downloads/${files[0].name}`);

  const bills = fileReport.verify.tables.find((t: any) => t.table === 'bills');
  assert.deepEqual([bills.expectedRows, bills.actualRows], [4, 4]);
  assert.equal(bills.sums.total_paise.actual, 35750 + 12000 + 12000 + 9999);
  const items = fileReport.verify.tables.find((t: any) => t.table === 'bill_items');
  assert.equal(items.actualRows, 3 + 1 + 1 + 1);

  // Exactly the business keys, none of the device prefs or foreign keys.
  const docKeys = (await driver.query<{ key: string }>('SELECT key FROM docs ORDER BY key')).map((r) => r.key);
  assert.ok(!docKeys.includes(KEYS.DARK_MODE));
  assert.ok(!docKeys.includes('unrelated_key'));
  assert.ok(docKeys.includes('mezban_bill_seq_20261118'));

  assert.deepEqual(storage.dump(), before, 'localStorage is byte-for-byte unchanged');
  const [meta] = await driver.query<{ value: string }>("SELECT value FROM meta WHERE key = 'import_status'");
  assert.equal(meta.value, 'verified');
});

test('typed columns hold paise and dates for later queries', async () => {
  populateDevice();
  const driver = new NodeSqliteDriver();
  await runSqliteBoot(deps(driver).d);
  const [k] = await driver.query<any>("SELECT amount_paise, type, date_key FROM customer_khata WHERE row_key = '5'");
  assert.deepEqual({ ...k }, { amount_paise: 30010, type: 'PAYMENT', date_key: '2026-11-19' });
  const [p] = await driver.query<any>("SELECT qty, rate_paise FROM purchase_entries WHERE item_id = 'p_onion'");
  assert.deepEqual({ ...p }, { qty: 5, rate_paise: 6050 });
  const days = await driver.query<any>("SELECT date_key, staff_id, status FROM attendance ORDER BY position");
  assert.deepEqual(days.map((r) => [r.date_key, r.staff_id, r.status]), [
    ['2026-11-03', '1', 'HALF_DAY'], ['2026-11-03', '7', 'PRESENT'], ['2026-11-04', null, null]
  ]);
});

// ---------- dual writes ----------

test('app writes after import are mirrored, and SQLite still matches exactly', async () => {
  populateDevice();
  const driver = new NodeSqliteDriver();
  const mirror = mirrorOf(await runSqliteBoot(deps(driver).d));

  createBillTransaction(340, 5, 17, 0, 357, 'CASH', 400, 43, 'Admin', [
    { itemId: 1, name: 'Zinger', unitPrice: 120, quantity: 2, isVeg: false, lineTotal: 240 },
    { itemId: 2, name: 'Paneer', unitPrice: 100, quantity: 1, isVeg: true, lineTotal: 100 }
  ]);
  addCustomerKhataTx('Zaid', 'UDHAAR', 120, 'roll');
  createKhataRecoveryBill('Rahman', 300, 'UPI', '2026-11-19');
  deleteBillRecord('OLD-1');
  deleteCustomerKhataTx(loadCustomerKhata().find((t) => t.customerName === 'Zaid')!.id);
  savePurchaseLedger({ '2026-11-18': { p_onion: { itemId: 'p_onion', qty: 6, rate: 60 } } });
  saveAttendance({ '2026-11-03': { 7: 'ABSENT' } });
  kv.removeItem(KEYS.OVERHEAD_BY_MONTH);
  setDarkMode(false);

  const v = await verifyNow(mirror);
  assert.equal(v.ok, true, v.problems.join('; '));
  assert.equal(await count(driver, 'overhead_months'), 0);
  const [d] = await driver.query<{ n: number }>(`SELECT COUNT(*) AS n FROM docs WHERE key = '${KEYS.OVERHEAD_BY_MONTH}'`);
  assert.equal(Number(d.n), 0, 'removed key is removed from SQLite');
});

test('a new bill on a device with 500 bills writes only that bill, not the whole table', async () => {
  const t0 = new Date(2026, 9, 1).getTime();
  storage.setItem(KEYS.BILLS, JSON.stringify(Array.from({ length: 500 }, (_, i) => bill(`MZB-X-${i}`, t0 + (500 - i) * 60_000, 100, 2))));
  const driver = new NodeSqliteDriver();
  const mirror = mirrorOf(await runSqliteBoot(deps(driver).d));

  const realExecute = driver.execute.bind(driver);
  let rowsWritten = 0;
  driver.execute = async (batches) => {
    // Count only bill rows (the audit log and bill counter are separate small keys).
    rowsWritten += batches.filter((b) => /\b(bills|bill_items)\b/.test(b.sql)).reduce((s, b) => s + (b.rows ? b.rows.length : 1), 0);
    return realExecute(batches);
  };
  createBillTransaction(100, 0, 0, 0, 100, 'CASH', 100, 0, 'Admin', [
    { itemId: 1, name: 'Zinger', unitPrice: 100, quantity: 1, isVeg: false, lineTotal: 100 }
  ]);
  await mirror.flush();
  // bill row + delete old lines + 1 line
  assert.ok(rowsWritten <= 3, `wrote ${rowsWritten} bill rows`);
  assert.equal((await verifyNow(mirror)).ok, true);
  assert.equal(await count(driver, 'bills'), 501);
});

test('writes made while the import is running are applied afterwards', async () => {
  populateDevice();
  const driver = new NodeSqliteDriver();
  const realExecute = driver.execute.bind(driver);
  let injected = false;
  driver.execute = async (batches) => {
    if (!injected && batches.some((b) => b.sql === 'DELETE FROM docs WHERE business_id = ?')) {
      injected = true; // first big execute = the import; write in the middle of it
      addCustomerKhataTx('During Import', 'UDHAAR', 50, '');
    }
    return realExecute(batches);
  };
  const mirror = mirrorOf(await runSqliteBoot(deps(driver).d));
  const v = await verifyNow(mirror);
  assert.equal(v.ok, true, v.problems.join('; '));
  const names = (await driver.query<{ customer_name: string }>('SELECT customer_name FROM customer_khata')).map((r) => r.customer_name);
  assert.ok(names.includes('During Import'));
});

test('restore from backup (many keys at once) is mirrored', async () => {
  populateDevice();
  const backup = exportAppDataJSON();
  const driver = new NodeSqliteDriver();
  const mirror = mirrorOf(await runSqliteBoot(deps(driver).d));
  storage.setItem(KEYS.BILLS, '[]');
  assert.equal(importAppDataJSON(backup), true);
  assert.equal((await verifyNow(mirror)).ok, true);
  assert.equal(await count(driver, 'bills'), getBills().length);
});

// ---------- failures never touch localStorage ----------

test('backup failure: no import, nothing in SQLite tables, retried next launch', async () => {
  populateDevice();
  const before = storage.dump();
  const driver = new NodeSqliteDriver();
  const s = await runSqliteBoot(deps(driver, { saveFile: async () => { throw new Error('Downloads not writable'); } }).d);
  assert.equal(s.state, 'failed');
  assert.match((s as any).reason, /backup before import failed/);
  assert.equal(await count(driver, 'bills'), 0);
  assert.equal(await count(driver, 'docs'), 0);
  assert.deepEqual(storage.dump(), before);

  const again = await runSqliteBoot(deps(driver).d);
  assert.equal(again.state, 'imported');
});

test('import that fails half-way leaves no partial data (one transaction)', async () => {
  populateDevice();
  const before = storage.dump();
  const driver = new NodeSqliteDriver();
  await driver.open();
  const realExecute = driver.execute.bind(driver);
  driver.execute = async (batches) => {
    if (batches.some((b) => b.sql === 'DELETE FROM docs WHERE business_id = ?')) driver.failAfterStatements = 25;
    try { return await realExecute(batches); } finally { driver.failAfterStatements = null; }
  };
  const { d, files } = deps(driver);
  const s = await runSqliteBoot(d);
  assert.equal(s.state, 'failed');
  assert.equal(await count(driver, 'bills'), 0);
  assert.equal(await count(driver, 'menu_items'), 0);
  assert.equal(await count(driver, 'docs'), 0);
  assert.equal(JSON.parse(files[1].content).ok, false, 'report file says it failed');
  assert.deepEqual(storage.dump(), before);
});

test('verification mismatch: not marked verified, mirror not started; gives up after 3 attempts', async () => {
  populateDevice();
  const driver = new NodeSqliteDriver();
  const realQuery = driver.query.bind(driver);
  driver.query = async (sql: string, params?: string[]) => {
    const rows: any[] = await realQuery(sql, params);
    // Corrupt what verification reads back for bills.
    return sql.includes('FROM bills WHERE') && sql.includes('raw_json') ? rows.slice(1) : rows;
  };
  for (let attempt = 1; attempt <= MAX_IMPORT_ATTEMPTS; attempt++) {
    const s = await runSqliteBoot(deps(driver).d);
    assert.equal(s.state, 'failed', `attempt ${attempt}`);
    assert.match((s as any).reason, /data mismatch for mezban_bills/);
  }
  const s = await runSqliteBoot(deps(driver).d);
  assert.deepEqual(s, { state: 'gave-up', attempts: MAX_IMPORT_ATTEMPTS });

  // Not running: app writes do not reach SQLite.
  const before = await driver.query<{ n: number }>("SELECT COUNT(*) AS n FROM customer_khata");
  addCustomerKhataTx('X', 'UDHAAR', 1, '');
  await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(await driver.query("SELECT COUNT(*) AS n FROM customer_khata"), before);
});

// ---------- later launches ----------

test('next launch repairs keys that changed while the mirror was not running', async () => {
  populateDevice();
  const driver = new NodeSqliteDriver();
  const first = mirrorOf(await runSqliteBoot(deps(driver).d));
  await first.flush();
  first.disabled = true; // simulate the app being closed

  // Changes SQLite never saw (e.g. app killed before the mirror write).
  storage.setItem(KEYS.STAFF_KHATA, JSON.stringify([]));
  storage.setItem('mezban_bill_seq_20261119', '1');
  storage.removeItem(KEYS.RECIPE_RAW_UNITS);

  const s = await runSqliteBoot(deps(driver).d);
  assert.equal(s.state, 'verified');
  assert.deepEqual([...(s as any).repaired].sort(), [KEYS.STAFF_KHATA, 'mezban_bill_seq_20261119'].sort());
  const mirror = mirrorOf(s);
  assert.equal((await verifyNow(mirror)).ok, true);
  const log = await driver.query<{ kind: string }>('SELECT kind FROM import_log ORDER BY id');
  assert.deepEqual(log.map((r) => r.kind), ['import', 'repair']);
});

test('a failed SQLite write is kept queued and retried (SQLite is the main store); app data unaffected', async () => {
  populateDevice();
  const driver = new NodeSqliteDriver();
  const mirror = mirrorOf(await runSqliteBoot(deps(driver).d));

  driver.alwaysFail = true;
  addCustomerKhataTx('Queued 1', 'UDHAAR', 10, '');
  await mirror.flush();
  assert.ok(mirror.pendingCount >= 1, 'kept in the queue (khata + its audit entry)');
  addCustomerKhataTx('Queued 2', 'UDHAAR', 20, ''); // waits for the scheduled retry
  driver.alwaysFail = false;
  await new Promise((r) => setTimeout(r, 700)); // first retry after 500 ms
  await mirror.flush();
  assert.equal(mirror.pendingCount, 0);
  const v = await verifyNow(mirror);
  assert.equal(v.ok, true, v.problems.join('; '));
  const names = (await driver.query<{ customer_name: string }>('SELECT customer_name FROM customer_khata')).map((r) => r.customer_name);
  assert.ok(names.includes('Queued 1') && names.includes('Queued 2'));
  assert.equal(loadCustomerKhata().length, 4);
  mirror.stop();
});
