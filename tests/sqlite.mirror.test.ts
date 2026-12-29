// Phase 2b: SQLite mirror, one-time verified import, dual writes.
import { storage, resetEnv } from './support/browserEnv';
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { NodeSqliteDriver } from './support/nodeSqliteDriver';
import { kv, onStorageWrite, setStorageAdapter, browserStorageAdapter } from '../src/data/persistence';
import { KEYS } from '../src/data/keys';
import { runSqliteBoot, MAX_IMPORT_ATTEMPTS, type BootDeps, type MirrorStatus } from '../src/data/sqlite/importFlow';
import { SqliteMirror, snapshotDoc } from '../src/data/sqlite/mirror';
import { mapDoc, rebuildDoc } from '../src/data/sqlite/mapping';
import { DOC_SPECS, SPEC_BY_KEY } from '../src/data/sqlite/schema';
import {
  createBillTransaction, createKhataRecoveryBill, deleteBillRecord, exportAppDataJSON, importAppDataJSON, getBills
} from '../src/data/storage';
import { addCustomerKhataTx, deleteCustomerKhataTx, loadCustomerKhata } from '../src/utils/customerKhata';
import { savePurchaseLedger } from '../src/utils/dailyPurchase';
import { saveAttendance } from '../src/data/payroll';
import { setDarkMode } from '../src/data/devicePrefs';

const quiet = { info() {}, warn() {}, error() {} };

beforeEach(() => {
  resetEnv();
  setStorageAdapter(browserStorageAdapter);
});

function bill(no: string, ts: number, total: number, items = 1) {
  return {
    bill: { id: ts, billNumber: no, timestamp: ts, subtotal: total, taxRate: 5, taxAmount: Math.round(total * 5) / 100,
      discountAmount: 0, totalAmount: total, paymentMode: 'CASH', cashReceived: null, changeGiven: null, staffName: 'Admin', itemCount: items },
    items: Array.from({ length: items }, (_, i) => ({ id: ts + i + 1, billId: ts, itemId: i + 1, itemName: `Item ${i + 1}`,
      quantity: 1, unitPrice: total / items, lineTotal: total / items }))
  };
}

/** A device with every kind of data, including the awkward cases found in real data. */
function populateDevice() {
  const big = 'data:image/jpeg;base64,' + 'A'.repeat(950_000); // > 2 chunks
  storage.setItem(KEYS.DB_VERSION, '8');
  storage.setItem(KEYS.CATEGORIES, JSON.stringify([{ id: 1, name: 'Burgers', displayOrder: 1 }, { id: 2, name: 'Drinks', displayOrder: 2 }]));
  storage.setItem(KEYS.MENU_ITEMS, JSON.stringify([
    { id: 1, categoryId: 1, name: 'Zinger', price: 120, isVeg: false, isAvailable: true, sortOrder: 0, stockQuantity: 12, imageUrl: big },
    { id: 2, categoryId: 2, name: 'Campa', price: 20, isVeg: true, isAvailable: true, sortOrder: 1, stockQuantity: 40 }
  ]));
  storage.setItem(KEYS.STAFF, JSON.stringify([{ id: 1, name: 'Admin', pin: '1234', role: 'ADMIN', isActive: true }]));
  const t = new Date(2026, 10, 18, 13).getTime();
  storage.setItem(KEYS.BILLS, JSON.stringify([
    bill('MZB-20261118-0002', t + 60_000, 357.5, 3),
    bill('MZB-20261118-0001', t, 120),
    bill('MZB-20261118-0001', t, 120), // duplicate number in raw data
    { id: 77, billNumber: 'OLD-1', timestamp: t - 86_400_000, totalAmount: 99.99, items: [{ name: 'Legacy', qty: 2 }] } // flat legacy shape
  ]));
  storage.setItem(KEYS.CUSTOMER_KHATA, JSON.stringify([
    { id: 'ai-1763450000000', customerName: 'Rahman', amount: 850, type: 'DEBIT', note: 'Zinger x2', date: '2026-11-18', createdAt: 1763450000000 },
    { id: 5, customerName: 'Rahman', type: 'PAYMENT', amount: 300.1, description: 'cash', dateStr: '2026-11-19', timestamp: 2 }
  ]));
  storage.setItem(KEYS.STAFF_KHATA, JSON.stringify([{ id: 2, staffId: 7, staffName: 'Imran', type: 'ADVANCE', amount: 500, description: '', dateStr: '2026-11-03', timestamp: 2 }]));
  storage.setItem(KEYS.SALARY_PAYMENTS, JSON.stringify([{ id: 's1', staffId: 7, month: '2026-10', netPaid: 9000, paidDate: '2026-11-01' }]));
  storage.setItem(KEYS.ATTENDANCE, JSON.stringify({ '2026-11-03': { '7': 'PRESENT', '1': 'HALF_DAY' }, '2026-11-04': {} }));
  storage.setItem(KEYS.PURCHASE_CATALOG, JSON.stringify([{ id: 'p_onion', name: 'Onion', unitHint: 'per kg', defaultRate: 60 }]));
  storage.setItem(KEYS.PURCHASE_LEDGER, JSON.stringify({ '2026-11-18': { p_onion: { itemId: 'p_onion', qty: 5, rate: 60.5 } }, '2026-11-19': {} }));
  storage.setItem(KEYS.ITEM_RECIPES, JSON.stringify({ 1: { menuItemId: 1, ingredients: [{ id: 'a', rate: 10, qtyUsed: 1 }], packagingCost: 4, updatedAt: 1 } }));
  storage.setItem(KEYS.RECIPE_RAW_UNITS, JSON.stringify([{ id: 'ru_bun', name: 'Bun', unit: '1 pc', unitRate: 10 }]));
  storage.setItem(KEYS.OVERHEAD_BY_MONTH, JSON.stringify({ '2026-11': '15000', '2026-10': '' }));
  storage.setItem(KEYS.GST_RATE, '5');
  storage.setItem('mezban_bill_seq_20261118', '2');
  storage.setItem('mezbaan_menu_items', JSON.stringify([{ id: 9, name: 'Old Special' }])); // old copy → raw
  storage.setItem(KEYS.STAFF_KHATA + '_broken_test', '{not json'); // unknown business key, not JSON → raw
  storage.setItem(KEYS.DARK_MODE, 'true'); // device pref → never mirrored
  storage.setItem('unrelated_key', 'x'); // not ours → ignored
}

function deps(driver: NodeSqliteDriver, extra: Partial<BootDeps> = {}) {
  const files: { name: string; content: string }[] = [];
  const d: BootDeps = {
    driver,
    source: { getItem: (k) => kv.getItem(k), keys: () => kv.keys() },
    subscribe: (l) => onStorageWrite((k) => l(k)),
    saveFile: async (name, content) => { files.push({ name, content }); return `Downloads/${name}`; },
    exportBackup: exportAppDataJSON,
    log: quiet,
    ...extra
  };
  return { d, files };
}

/** Verifies SQLite against what is in localStorage right now. */
async function verifyNow(mirror: SqliteMirror) {
  await mirror.flush();
  const snaps = new Map(mirror.businessKeys().map((k) => [k, snapshotDoc(k, kv.getItem(k))]));
  return mirror.verify(snaps);
}

function mirrorOf(s: MirrorStatus): SqliteMirror {
  assert.ok(s.state === 'imported' || s.state === 'verified', `expected running mirror, got ${s.state} ${'reason' in s ? s.reason : ''}`);
  return (s as any).mirror;
}

async function count(driver: NodeSqliteDriver, table: string): Promise<number> {
  const [r] = await driver.query<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table}`);
  return Number(r.n);
}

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
    rowsWritten += batches.reduce((s, b) => s + (b.rows ? b.rows.length : 1), 0);
    return realExecute(batches);
  };
  createBillTransaction(100, 0, 0, 0, 100, 'CASH', 100, 0, 'Admin', [
    { itemId: 1, name: 'Zinger', unitPrice: 100, quantity: 1, isVeg: false, lineTotal: 100 }
  ]);
  await mirror.flush();
  // bill row + delete old lines + 1 line + docs row (+ the bill counter key)
  assert.ok(rowsWritten <= 6, `wrote ${rowsWritten} rows`);
  assert.equal((await verifyNow(mirror)).ok, true);
  assert.equal(await count(driver, 'bills'), 501);
});

test('writes made while the import is running are applied afterwards', async () => {
  populateDevice();
  const driver = new NodeSqliteDriver();
  const realExecute = driver.execute.bind(driver);
  let injected = false;
  driver.execute = async (batches) => {
    if (!injected && batches.length > 20) {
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
    if (batches.length > 20) driver.failAfterStatements = 25;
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

test('a failed mirror write is rewritten in full on the next write; repeated failures pause the mirror', async () => {
  populateDevice();
  const driver = new NodeSqliteDriver();
  const mirror = mirrorOf(await runSqliteBoot(deps(driver).d));

  driver.alwaysFail = true;
  addCustomerKhataTx('Lost?', 'UDHAAR', 10, '');
  await mirror.flush();
  driver.alwaysFail = false;
  addCustomerKhataTx('Next', 'UDHAAR', 20, '');
  assert.equal((await verifyNow(mirror)).ok, true, 'both entries present after the full rewrite');

  driver.alwaysFail = true;
  for (let i = 0; i < 5; i++) {
    addCustomerKhataTx(`F${i}`, 'UDHAAR', 1, '');
    await mirror.flush();
  }
  assert.equal(mirror.disabled, true);
  assert.equal(loadCustomerKhata().length, 2 + 2 + 5, 'app data unaffected');
});
