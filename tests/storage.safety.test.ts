// Phase 0: data-safety tests for migration, menu reset, and backup/restore.
import { storage, resetEnv, dispatchedEvents } from './support/browserEnv';
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  checkAndMigrateDatabase,
  seedMenu,
  getBills,
  getMenuItems,
  getCategories,
  exportAppDataJSON,
  importAppDataJSON,
  getGstEnabled,
  getGstRate,
  getRestaurantGstin,
  getLowStockThreshold,
  ROOM_DB_VERSION,
  DB_VERSION_KEY
} from '../src/data/storage';
import { INITIAL_CATEGORIES, INITIAL_MENU_ITEMS } from '../src/data/initialData';

const BILLS_KEY = 'mezban_bills';
const MENU_KEY = 'mezban_menu_items';
const CATS_KEY = 'mezban_categories';

function sampleBill(billNumber: string, total: number) {
  return {
    bill: {
      id: 1000,
      billNumber,
      timestamp: new Date(2026, 10, 3, 13, 0).getTime(),
      subtotal: total,
      taxRate: 0,
      taxAmount: 0,
      discountAmount: 0,
      totalAmount: total,
      paymentMode: 'CASH',
      cashReceived: total,
      changeGiven: 0,
      staffName: 'Admin',
      itemCount: 1,
      gstin: ''
    },
    items: [{ id: 1001, billId: 1000, itemId: 99, itemName: 'House Special', quantity: 1, unitPrice: total, lineTotal: total }]
  };
}

const customMenu = [
  { id: 99, categoryId: 1, name: 'House Special', price: 150, isVeg: false, isAvailable: true, sortOrder: 0, stockQuantity: 10 }
];
const customCats = [{ id: 1, name: 'Burgers', displayOrder: 1 }];

beforeEach(() => resetEnv());

// ---------- Migration safety ----------

test('fresh install seeds the official menu', () => {
  checkAndMigrateDatabase();
  assert.equal(JSON.parse(storage.getItem(CATS_KEY)!).length, INITIAL_CATEGORIES.length);
  assert.equal(JSON.parse(storage.getItem(MENU_KEY)!).length, INITIAL_MENU_ITEMS.length);
  assert.equal(storage.getItem(BILLS_KEY), null, 'bills are not created or touched');
});

test('custom/renamed menu without official items keeps bills and menu', () => {
  // Previously this exact state (no "American Chicken Burger", no imageUrl,
  // no "Drinks" category) triggered a wipe of all bills.
  storage.setItem(DB_VERSION_KEY, String(ROOM_DB_VERSION));
  storage.setItem(CATS_KEY, JSON.stringify(customCats));
  storage.setItem(MENU_KEY, JSON.stringify(customMenu));
  storage.setItem(BILLS_KEY, JSON.stringify([sampleBill('MZB-20261103-0001', 150)]));

  getCategories();
  getMenuItems();

  assert.equal(getBills().length, 1);
  assert.equal(getBills()[0].bill.billNumber, 'MZB-20261103-0001');
  assert.deepEqual(getCategories(), customCats);
  assert.equal(getMenuItems()[0].name, 'House Special');
});

test('old DB version keeps bills and menu (only rounds prices, as before)', () => {
  storage.setItem(DB_VERSION_KEY, '3');
  storage.setItem(CATS_KEY, JSON.stringify(customCats));
  storage.setItem(MENU_KEY, JSON.stringify([{ ...customMenu[0], price: 147 }]));
  storage.setItem(BILLS_KEY, JSON.stringify([sampleBill('MZB-20261103-0001', 147)]));

  checkAndMigrateDatabase();

  assert.equal(getBills().length, 1);
  assert.equal(getBills()[0].bill.totalAmount, 147, 'stored bill totals are never altered');
  assert.equal(getMenuItems()[0].price, 150, 'existing ₹10 rounding migration still applies to menu prices');
  assert.equal(storage.getItem(DB_VERSION_KEY), String(ROOM_DB_VERSION));
});

test('Restore Official Menu (seedMenu) replaces menu but keeps all bills and ledgers', () => {
  storage.setItem(BILLS_KEY, JSON.stringify([sampleBill('MZB-20261103-0001', 150)]));
  storage.setItem('mezbaan_customer_khata_tx', JSON.stringify([{ id: 1, customerName: 'Rahman', type: 'UDHAAR', amount: 850 }]));
  storage.setItem(MENU_KEY, JSON.stringify(customMenu));

  seedMenu(true);

  assert.equal(getBills().length, 1);
  assert.equal(JSON.parse(storage.getItem('mezbaan_customer_khata_tx')!).length, 1);
  assert.equal(JSON.parse(storage.getItem(MENU_KEY)!).length, INITIAL_MENU_ITEMS.length);
});

// ---------- Backup / restore ----------

function populateFullDevice() {
  storage.setItem(DB_VERSION_KEY, String(ROOM_DB_VERSION));
  storage.setItem(CATS_KEY, JSON.stringify(customCats));
  storage.setItem(MENU_KEY, JSON.stringify(customMenu));
  storage.setItem('mezban_staff', JSON.stringify([
    { id: 1, name: 'Admin', pin: '1234', role: 'ADMIN', isActive: true },
    { id: 7, name: 'Imran', pin: '0000', role: 'FOOD_MAKER', isActive: true }
  ]));
  storage.setItem(BILLS_KEY, JSON.stringify([sampleBill('MZB-20261103-0001', 150), sampleBill('MZB-20261103-0002', 220)]));
  storage.setItem('mezban_gst_enabled', 'false');
  storage.setItem('mezban_gst_rate', '12');
  storage.setItem('mezban_restaurant_gstin', '29ABCDE1234F1Z5');
  storage.setItem('mezban_low_stock_threshold', '8');
  storage.setItem('mezbaan_customer_khata_tx', JSON.stringify([{ id: 1, customerName: 'Rahman', type: 'UDHAAR', amount: 850, description: '', dateStr: '2026-11-03', timestamp: 1 }]));
  storage.setItem('mezbaan_staff_khata_entries', JSON.stringify([{ id: 2, staffId: 7, staffName: 'Imran', type: 'ADVANCE', amount: 500, description: '', dateStr: '2026-11-03', timestamp: 2 }]));
  storage.setItem('mezbaan_staff_salary_payments', JSON.stringify([{ id: 's1', staffId: 7, month: '2026-10', netPaid: 9000, paidDate: '2026-11-01' }]));
  storage.setItem('mezbaan_staff_attendance', JSON.stringify({ '2026-11-03': { '7': 'PRESENT' } }));
  storage.setItem('mezbaan_purchase_catalog_v1', JSON.stringify([{ id: 'p_onion', name: 'Onion', unitHint: 'per kg', defaultRate: 60 }]));
  storage.setItem('mezbaan_daily_purchase_ledger_v1', JSON.stringify({ '2026-11-03': { p_onion: { itemId: 'p_onion', qty: 5, rate: 60 } } }));
  storage.setItem('mezbaan_item_recipes_v1', JSON.stringify({ 99: { menuItemId: 99, ingredients: [], packagingCost: 5, updatedAt: 1 } }));
  storage.setItem('mezbaan_recipe_raw_units_v1', JSON.stringify([{ id: 'ru_bun', name: 'Bun', unit: '1 pc', unitRate: 10 }]));
  storage.setItem('mezbaan_profit_overhead_by_month_v1', JSON.stringify({ '2026-11': '15000' }));
}

const BUSINESS_KEYS = [
  CATS_KEY, MENU_KEY, 'mezban_staff', BILLS_KEY,
  'mezban_gst_enabled', 'mezban_gst_rate', 'mezban_restaurant_gstin', 'mezban_low_stock_threshold',
  'mezbaan_customer_khata_tx', 'mezbaan_staff_khata_entries', 'mezbaan_staff_salary_payments',
  'mezbaan_staff_attendance', 'mezbaan_purchase_catalog_v1', 'mezbaan_daily_purchase_ledger_v1',
  'mezbaan_item_recipes_v1', 'mezbaan_recipe_raw_units_v1', 'mezbaan_profit_overhead_by_month_v1'
];

function parsedValues(keys: string[]) {
  return Object.fromEntries(keys.map((k) => {
    const raw = storage.getItem(k);
    try { return [k, raw === null ? null : JSON.parse(raw)]; } catch { return [k, raw]; }
  }));
}

test('export then restore on an empty device reproduces every business key (PINs excluded)', () => {
  populateFullDevice();
  const before = parsedValues(BUSINESS_KEYS);
  // Phase 3: backups never contain PINs.
  before['mezban_staff'] = (before['mezban_staff'] as any[]).map(({ pin: _p, ...rest }) => rest);
  const backup = exportAppDataJSON();

  resetEnv();
  assert.equal(importAppDataJSON(backup), true);

  assert.deepEqual(parsedValues(BUSINESS_KEYS), before);
  assert.equal(getGstEnabled(), false);
  assert.equal(getGstRate(), 12);
  assert.equal(getRestaurantGstin(), '29ABCDE1234F1Z5');
  assert.equal(getLowStockThreshold(), 8);
});

test('restore of an old v1 backup works (previously threw on undefined GST setters)', () => {
  const v1 = JSON.stringify({
    version: 1,
    exportedAt: '2026-10-01T00:00:00.000Z',
    categories: customCats,
    menuItems: customMenu,
    staff: [{ id: 1, name: 'Admin', pin: '1234', role: 'ADMIN', isActive: true }],
    bills: [sampleBill('MZB-20261001-0001', 300)],
    gstEnabled: true,
    gstRate: 5,
    gstin: ' 07aaaaa0000a1z5 '
  });
  storage.setItem('mezbaan_customer_khata_tx', JSON.stringify([{ id: 9, customerName: 'Kept', type: 'PAYMENT', amount: 100 }]));

  assert.equal(importAppDataJSON(v1), true);
  assert.equal(getBills().length, 1);
  assert.equal(getGstRate(), 5);
  assert.equal(getRestaurantGstin(), '07AAAAA0000A1Z5');
  assert.ok(dispatchedEvents.includes('mezban_gst_rate_changed'));
  // Keys absent from the backup are left alone, not cleared.
  assert.equal(JSON.parse(storage.getItem('mezbaan_customer_khata_tx')!)[0].customerName, 'Kept');
});

test('invalid JSON is rejected and nothing changes', () => {
  populateFullDevice();
  const before = storage.dump();
  assert.equal(importAppDataJSON('{not json'), false);
  assert.deepEqual(storage.dump(), before);
});

test('one malformed field rejects the whole restore and nothing changes', () => {
  populateFullDevice();
  const before = storage.dump();
  const bad = JSON.stringify({ version: 2, menuItems: [], bills: { oops: true } });
  assert.equal(importAppDataJSON(bad), false);
  assert.deepEqual(storage.dump(), before);
});

test('backup with no recognizable data is rejected', () => {
  populateFullDevice();
  const before = storage.dump();
  assert.equal(importAppDataJSON(JSON.stringify({ hello: 'world' })), false);
  assert.deepEqual(storage.dump(), before);
});

test('a write failure part-way through rolls every key back', () => {
  populateFullDevice();
  const backup = exportAppDataJSON();
  // Change device data so a successful restore would be visible.
  storage.setItem(BILLS_KEY, JSON.stringify([sampleBill('MZB-20261229-0001', 999)]));
  storage.removeItem('mezbaan_purchase_catalog_v1');
  const before = storage.dump();

  storage.failOnKey = 'mezbaan_daily_purchase_ledger_v1'; // a key written late in the plan
  assert.equal(importAppDataJSON(backup), false);
  storage.failOnKey = null;

  assert.deepEqual(storage.dump(), before, 'device data is exactly as before the restore');
});

test('Google Sheet backup restores attendance recorded by staff name', () => {
  // Sheet backups carry attendanceByName so records survive staff-ID changes.
  storage.setItem('mezban_staff', JSON.stringify([{ id: 42, name: 'Imran', pin: '0000', role: 'FOOD_MAKER', isActive: true }]));
  const sheetBackup = JSON.stringify({
    version: 2,
    attendance: { '2026-11-02': { '7': 'ABSENT' } },
    attendanceByName: { '2026-11-03': { imran: 'PRESENT' } },
    staffKhata: [],
    customerKhata: [],
    salaryPayments: []
  });

  assert.equal(importAppDataJSON(sheetBackup), true);
  const att = JSON.parse(storage.getItem('mezbaan_staff_attendance')!);
  assert.equal(att['2026-11-03']['42'], 'PRESENT');
  assert.equal(att['2026-11-02']['7'], 'ABSENT');
});
