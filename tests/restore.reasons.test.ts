// Restore: exact failure reasons, and older / Google Sheet backup formats.
import { storage, resetEnv } from './support/browserEnv';
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { restoreAppDataJSON, getBills, getGstRate, getGstEnabled, getRestaurantGstin } from '../src/data/storage';
import { setStorageAdapter, browserStorageAdapter } from '../src/data/persistence';
import { KEYS } from '../src/data/keys';
import { loadStaffKhata } from '../src/utils/staffKhata';
import { loadCustomerKhata } from '../src/utils/customerKhata';

beforeEach(() => {
  resetEnv();
  setStorageAdapter(browserStorageAdapter);
});

const bill = (no: string, total: number) => ({
  bill: { id: 1, billNumber: no, timestamp: new Date(2026, 10, 3, 13).getTime(), subtotal: total, taxRate: 0, taxAmount: 0,
    discountAmount: 0, totalAmount: total, paymentMode: 'CASH', cashReceived: total, changeGiven: 0, staffName: 'Admin', itemCount: 1 },
  items: [{ id: 2, billId: 1, itemId: 1, itemName: 'Zinger', quantity: 1, unitPrice: total, lineTotal: total }]
});

const staffEntry = { id: 2, staffId: 7, staffName: 'Imran', type: 'ADVANCE', amount: 500, description: '', dateStr: '2026-11-03', timestamp: 2 };

test('old Sheet backup with empty (null) fields restores the rest and says what was skipped', () => {
  storage.setItem(KEYS.ITEM_RECIPES, JSON.stringify({ 1: { menuItemId: 1, ingredients: [], packagingCost: 4, updatedAt: 1 } }));
  const r = restoreAppDataJSON(JSON.stringify({
    version: 1,
    bills: [bill('MZB-20261103-0001', 150), bill('MZB-20261103-0002', 220)],
    customerKhata: [{ id: 1, customerName: 'Rahman', type: 'UDHAAR', amount: 850, description: '', dateStr: '2026-11-03', timestamp: 1 }],
    itemRecipes: null,
    purchaseLedger: null,
    attendance: null,
    gstRate: 5,
    gstEnabled: true
  }));
  assert.equal(r.ok, true, r.error);
  assert.equal(getBills().length, 2);
  assert.equal(loadCustomerKhata()[0].customerName, 'Rahman');
  assert.ok(storage.getItem(KEYS.ITEM_RECIPES)!.includes('menuItemId'), 'device recipes kept');
  for (const field of ['itemRecipes', 'purchaseLedger', 'attendance']) {
    assert.ok(r.warnings.includes(`"${field}" was empty in the backup, so it was skipped (device data kept)`), field);
  }
  assert.deepEqual(r.restored.sort(), ['bills', 'customerKhata', 'gstEnabled', 'gstRate'].sort());
});

test('lists and objects saved as JSON text (Sheet round trip) are read', () => {
  const r = restoreAppDataJSON(JSON.stringify({
    bills: JSON.stringify([bill('MZB-20261103-0001', 150)]),
    staffKhata: JSON.stringify([staffEntry]),
    attendanceByName: JSON.stringify({ '2026-11-03': { imran: 'PRESENT' } }),
    staff: [{ id: 7, name: 'Imran', pin: '0000', role: 'FOOD_MAKER', isActive: true }]
  }));
  assert.equal(r.ok, true, r.error);
  assert.equal(getBills().length, 1);
  assert.equal(loadStaffKhata()[0].amount, 500);
  assert.equal(JSON.parse(storage.getItem(KEYS.ATTENDANCE)!)['2026-11-03']['7'], 'PRESENT');
  assert.ok(r.warnings.some((w) => w.startsWith('"bills" was stored as text')));
});

test('device bug: an empty list [] for attendance (or any empty record map) is read as empty, not a reason to refuse', () => {
  // Exact case from the phone: "attendance" should be an object, but the backup has a list (0 items).
  const r = restoreAppDataJSON(JSON.stringify({
    bills: [bill('MZB-20261103-0001', 150)],
    attendance: [],
    attendanceByName: [],
    purchaseLedger: [],
    itemRecipes: '[]',
    profitOverheadByMonth: []
  }));
  assert.equal(r.ok, true, r.error);
  assert.equal(getBills().length, 1);
  assert.deepEqual(JSON.parse(storage.getItem(KEYS.ATTENDANCE)!), {});
  assert.deepEqual(JSON.parse(storage.getItem(KEYS.PURCHASE_LEDGER)!), {});
  assert.deepEqual(JSON.parse(storage.getItem(KEYS.ITEM_RECIPES)!), {});
  assert.ok(!r.warnings.some((w) => w.includes('attendance')), 'no scary warning for an empty map');
});

test('a NON-empty list where a record map belongs is still refused (its shape is unknown)', () => {
  storage.setItem(KEYS.BILLS, JSON.stringify([bill('KEEP', 1)]));
  const before = storage.dump();
  const r = restoreAppDataJSON(JSON.stringify({ bills: [bill('NEW', 2)], attendance: [{ '2026-11-03': { 7: 'PRESENT' } }] }));
  assert.equal(r.ok, false);
  assert.equal(r.error, '"attendance" should be an object, but the backup has a list (1 items)');
  assert.deepEqual(storage.dump(), before);
});

test('settings stored as text are converted; unreadable settings are skipped, not fatal', () => {
  const r1 = restoreAppDataJSON(JSON.stringify({ bills: [], gstRate: '12', gstEnabled: 'false', gstin: ' 29abcde1234f1z5 ', lowStockThreshold: '8' }));
  assert.equal(r1.ok, true, r1.error);
  assert.equal(getGstRate(), 12);
  assert.equal(getGstEnabled(), false);
  assert.equal(getRestaurantGstin(), '29ABCDE1234F1Z5');

  const r2 = restoreAppDataJSON(JSON.stringify({ bills: [bill('B1', 10)], gstRate: 'abc', gstEnabled: 'maybe' }));
  assert.equal(r2.ok, true, r2.error);
  assert.equal(getBills().length, 1);
  assert.equal(getGstRate(), 12, 'unchanged');
  assert.ok(r2.warnings.some((w) => w === '"gstRate" should be a number, but the backup has text (3 characters); GST rate was not changed'));
  assert.ok(r2.warnings.some((w) => w.startsWith('"gstEnabled" should be true/false')));
});

test('wrong structure in a data field: nothing restored, error names the field and what it found', () => {
  storage.setItem(KEYS.BILLS, JSON.stringify([bill('KEEP', 1)]));
  const before = storage.dump();
  const r = restoreAppDataJSON(JSON.stringify({ bills: [bill('NEW', 2)], staffKhata: { entries: [staffEntry], salaryPayments: [] } }));
  assert.equal(r.ok, false);
  assert.equal(r.error, '"staffKhata" should be a list, but the backup has an object with fields: entries, salaryPayments');
  assert.deepEqual(storage.dump(), before);
  assert.deepEqual(storage.auditActions(), ['data.restore.failed']);
});

test('exact reasons for unreadable backups', () => {
  assert.match(restoreAppDataJSON('<html>Sign in</html>').error!, /^the backup is not valid JSON \(/);
  assert.equal(restoreAppDataJSON('[1,2]').error, 'the backup should be an object, but it is a list (2 items)');
  assert.equal(restoreAppDataJSON('{"hello":1,"world":2}').error, 'no Mezbaan data found in the backup (fields present: hello, world)');
  assert.equal(restoreAppDataJSON('{"bills":"oops"}').error, '"bills" should be a list, but the backup has text (4 characters)');
});

test('storage full: error names the key and size, and everything is rolled back', () => {
  storage.setItem(KEYS.BILLS, JSON.stringify([bill('KEEP', 1)]));
  const before = storage.dump();
  storage.failOnKey = KEYS.ATTENDANCE; // written last
  const r = restoreAppDataJSON(JSON.stringify({ bills: [bill('NEW', 2)], attendance: { '2026-11-03': { 7: 'PRESENT' } } }));
  storage.failOnKey = null;
  assert.equal(r.ok, false);
  assert.match(r.error!, /^could not save "mezbaan_staff_attendance" \(0 KB\): QuotaExceededError/);
  assert.deepEqual(storage.dump(), before);
});
