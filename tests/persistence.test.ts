// Phase 2a: every storage access goes through src/data/persistence.ts.
import { storage, resetEnv } from './support/browserEnv';
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { kv, setStorageAdapter, onStorageWrite, browserStorageAdapter, readJson, type StorageAdapter } from '../src/data/persistence';
import { KEYS, isDevicePrefKey } from '../src/data/keys';
import { createBillTransaction, createKhataRecoveryBill, getBills, exportAppDataJSON, importAppDataJSON, saveGstEnabled } from '../src/data/storage';
import { addCustomerKhataTx } from '../src/utils/customerKhata';
import { addStaffKhataEntry } from '../src/utils/staffKhata';
import { savePurchaseLedger } from '../src/utils/dailyPurchase';
import { saveItemRecipes } from '../src/utils/recipeCosting';
import { loadSalaryPayments, saveSalaryPayments, loadAttendance, saveAttendance } from '../src/data/payroll';
import { loadOverheadByMonth, saveOverheadByMonth } from '../src/data/overhead';
import { getDarkMode, setDarkMode, getGoogleSheetUrl, setGoogleSheetUrl } from '../src/data/devicePrefs';

beforeEach(() => {
  resetEnv();
  setStorageAdapter(browserStorageAdapter);
});

/** Removes comments so mentions of localStorage in docs don't count. */
function stripComments(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
}

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...sourceFiles(p));
    else if (/\.(ts|tsx)$/.test(name)) out.push(p);
  }
  return out;
}

test('no source file outside src/data/persistence.ts touches localStorage', () => {
  const root = new URL('../src', import.meta.url).pathname;
  const offenders = sourceFiles(root)
    .filter((f) => !f.endsWith(join('data', 'persistence.ts')))
    .filter((f) => /\blocalStorage\b/.test(stripComments(readFileSync(f, 'utf8'))))
    .map((f) => relative(root, f));
  assert.deepEqual(offenders, []);
});

class MemoryAdapter implements StorageAdapter {
  map = new Map<string, string>();
  getItem(k: string) { return this.map.has(k) ? this.map.get(k)! : null; }
  setItem(k: string, v: string) { this.map.set(k, v); }
  removeItem(k: string) { this.map.delete(k); }
}

test('a swapped adapter receives every write; browser storage is untouched', () => {
  const mem = new MemoryAdapter();
  setStorageAdapter(mem);

  createBillTransaction(100, 0, 0, 0, 100, 'CASH', 100, 0, 'Admin', [
    { itemId: 1, name: 'Zinger', unitPrice: 100, quantity: 1, isVeg: false, lineTotal: 100 }
  ]);
  addCustomerKhataTx('Rahman', 'UDHAAR', 850, '');
  addStaffKhataEntry(7, 'Imran', 'ADVANCE', 500, '');
  saveSalaryPayments([{ id: 's1', staffId: 7, month: '2026-10', netPaid: 9000, paidDate: '2026-11-01' }]);
  saveAttendance({ '2026-11-03': { 7: 'PRESENT' } });
  savePurchaseLedger({ '2026-11-03': { p_onion: { itemId: 'p_onion', qty: 5, rate: 60 } } });
  saveItemRecipes({});
  saveOverheadByMonth({ '2026-11': '15000' });
  saveGstEnabled(false);
  setDarkMode(true);

  assert.equal(storage.length, 0, 'nothing written to browser localStorage');
  for (const key of [KEYS.BILLS, KEYS.CUSTOMER_KHATA, KEYS.STAFF_KHATA, KEYS.SALARY_PAYMENTS, KEYS.ATTENDANCE,
    KEYS.PURCHASE_LEDGER, KEYS.ITEM_RECIPES, KEYS.OVERHEAD_BY_MONTH, KEYS.GST_ENABLED, KEYS.GST_ENABLED_LEGACY, KEYS.DARK_MODE]) {
    assert.ok(mem.map.has(key), `adapter has ${key}`);
  }
  assert.equal(getBills().length, 1);
  assert.equal(loadSalaryPayments()[0].netPaid, 9000);
  assert.equal(loadAttendance()['2026-11-03'][7], 'PRESENT');
  assert.equal(getDarkMode(), true);
});

test('write listeners see each write with its key; listener errors do not break writes', () => {
  const seen: [string, string | null][] = [];
  const offBad = onStorageWrite(() => { throw new Error('listener bug'); });
  const off = onStorageWrite((k, v) => seen.push([k, v]));
  addCustomerKhataTx('Zaid', 'UDHAAR', 100, '');
  kv.removeItem(KEYS.CUSTOMER_KHATA);
  off(); offBad();
  addCustomerKhataTx('Zaid', 'UDHAAR', 100, '');

  // khata write, its audit entry, then the removal
  assert.deepEqual(seen.map(([k]) => k), [KEYS.CUSTOMER_KHATA, KEYS.AUDIT_LOG, KEYS.CUSTOMER_KHATA]);
  assert.equal(JSON.parse(seen[0][1]!)[0].customerName, 'Zaid');
  assert.deepEqual(seen[2], [KEYS.CUSTOMER_KHATA, null]);
});

test('a failing adapter write throws and is not reported to listeners (restore can roll back)', () => {
  const mem = new MemoryAdapter();
  mem.setItem = () => { throw new Error('QuotaExceededError'); };
  setStorageAdapter(mem);
  const seen: [string, string | null][] = [];
  const off = onStorageWrite((k, v) => seen.push([k, v]));
  assert.throws(() => kv.setItem('x', 'y'));
  assert.equal(importAppDataJSON(JSON.stringify({ bills: [] })), false);
  off();
  // Only the rollback's removal of the never-written key is reported; no failed value write is.
  assert.deepEqual(seen, [[KEYS.BILLS, null]]);
});

test('key values are unchanged from earlier versions (existing data keeps loading)', () => {
  assert.equal(KEYS.BILLS, 'mezban_bills');
  assert.equal(KEYS.MENU_ITEMS, 'mezban_menu_items');
  assert.equal(KEYS.CUSTOMER_KHATA, 'mezbaan_customer_khata_tx');
  assert.equal(KEYS.STAFF_KHATA, 'mezbaan_staff_khata_entries');
  assert.equal(KEYS.SALARY_PAYMENTS, 'mezbaan_staff_salary_payments');
  assert.equal(KEYS.ATTENDANCE, 'mezbaan_staff_attendance');
  assert.equal(KEYS.OVERHEAD_BY_MONTH, 'mezbaan_profit_overhead_by_month_v1');
  assert.ok(isDevicePrefKey(KEYS.DARK_MODE));
  assert.ok(!isDevicePrefKey(KEYS.BILLS));
});

test('payroll and overhead read the same data the old inline code did', () => {
  storage.setItem('mezbaan_staff_salary_payments', JSON.stringify([{ id: 'sal_1', staffId: 7, month: '2026-10', netPaid: 9000, paidDate: '2026-11-01' }]));
  storage.setItem('mezbaan_staff_attendance', JSON.stringify({ '2026-11-03': { '7': 'HALF_DAY' } }));
  storage.setItem('mezbaan_profit_overhead_v1', '12000'); // legacy single value only
  assert.equal(loadSalaryPayments()[0].id, 'sal_1');
  assert.equal(loadAttendance()['2026-11-03'][7], 'HALF_DAY');
  assert.deepEqual(loadOverheadByMonth(new Date(2026, 10, 18)), { '2026-11': '12000' });
  storage.setItem('mezbaan_profit_overhead_by_month_v1', JSON.stringify({ '2026-10': '9000' }));
  assert.deepEqual(loadOverheadByMonth(new Date(2026, 10, 18)), { '2026-10': '9000' });
  storage.setItem('mezbaan_staff_salary_payments', '{broken');
  assert.deepEqual(loadSalaryPayments(), []);
  assert.deepEqual(readJson('missing', { a: 1 }), { a: 1 });
});

test('Google Sheet URL is trimmed and stays a device preference', () => {
  setGoogleSheetUrl('  https://script.google.com/macros/s/abc/exec  ');
  assert.equal(getGoogleSheetUrl(), 'https://script.google.com/macros/s/abc/exec');
  assert.equal(JSON.parse(exportAppDataJSON()).googleSheetUrl, undefined, 'not in business backups');
});

// ---------- khata recovery bill (moved from SalesScreen) ----------

test('khata payment creates a KHT bill with the same fields as before', () => {
  const list = createKhataRecoveryBill('Rahman', 300, 'UPI', '2026-11-19');
  const b = list[0];
  assert.match(b.bill.billNumber, /^KHT-20261119-\d{4}$/);
  assert.equal(b.bill.totalAmount, 300);
  assert.equal(b.bill.subtotal, 300);
  assert.equal(b.bill.taxAmount, 0);
  assert.equal(b.bill.paymentMode, 'UPI');
  assert.equal(b.bill.cashReceived, null);
  assert.equal(b.bill.customerName, 'Rahman');
  assert.equal(new Date(b.bill.timestamp).getDate(), 19);
  assert.deepEqual(
    [b.items[0].itemId, b.items[0].itemName, b.items[0].quantity, b.items[0].lineTotal],
    [99999, 'Khata Recovery (Rahman)', 1, 300]
  );
  assert.equal(getBills().length, 1);
});

test('khata payment bill numbers never collide (a duplicate number used to hide a bill)', () => {
  const realRandom = Math.random;
  try {
    Math.random = () => 0.5; // always the same 4 digits
    createKhataRecoveryBill('A', 100, 'CASH', '2026-11-19');
    createKhataRecoveryBill('B', 200, 'CASH', '2026-11-19');
    createKhataRecoveryBill('C', 300, 'CASH', '2026-11-19');
  } finally {
    Math.random = realRandom;
  }
  const bills = getBills();
  assert.equal(bills.length, 3, 'all three payments are kept');
  assert.equal(new Set(bills.map((b) => b.bill.billNumber)).size, 3);
});
