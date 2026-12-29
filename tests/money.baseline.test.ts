// Phase 0 baseline: pins the CURRENT behavior of the money functions that can
// be tested without UI. Phase 1 will change some of this deliberately; any
// such test change must be listed in that phase's notes.
import { storage, resetEnv } from './support/browserEnv';
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createBillTransaction, generateNextBillNumber, getBills } from '../src/data/storage';
import { calculateRecipeCost, ItemRecipe } from '../src/utils/recipeCosting';
import {
  addCustomerKhataTx,
  loadCustomerKhata,
  deleteCustomerKhataTx,
  clearCustomerAccount
} from '../src/utils/customerKhata';
import { addStaffKhataEntry, loadStaffKhata, clearStaffMonthKhata } from '../src/utils/staffKhata';
import { formatDateForBillId } from '../src/utils/format';
import type { CartLine } from '../src/types';

beforeEach(() => resetEnv());

const cart: CartLine[] = [
  { itemId: 1, name: 'Chicken Zinger Burger', unitPrice: 120, quantity: 2, isVeg: false, lineTotal: 240 },
  { itemId: 2, name: 'Paneer Burger', unitPrice: 100, quantity: 1, isVeg: true, lineTotal: 100 }
];

// ---------- Bills ----------

test('createBillTransaction stores the totals it is given, unchanged', () => {
  const r = createBillTransaction(340, 5, 17, 0, 357, 'CASH', 400, 43, 'Admin', cart, ' Rahman ');
  const saved = getBills()[0];

  assert.equal(saved.bill.subtotal, 340);
  assert.equal(saved.bill.taxRate, 5);
  assert.equal(saved.bill.taxAmount, 17);
  assert.equal(saved.bill.discountAmount, 0);
  assert.equal(saved.bill.totalAmount, 357);
  assert.equal(saved.bill.cashReceived, 400);
  assert.equal(saved.bill.changeGiven, 43);
  assert.equal(saved.bill.customerName, 'Rahman');
  assert.equal(saved.bill.itemCount, 3, 'itemCount is the sum of quantities');
  assert.deepEqual(saved.items.map((i) => [i.itemId, i.quantity, i.unitPrice, i.lineTotal]), [
    [1, 2, 120, 240],
    [2, 1, 100, 100]
  ]);
  assert.equal(r.total, 357);
  assert.equal(r.billNumber, saved.bill.billNumber);
});

test('bill numbers are sequential per day and never reuse an existing number', () => {
  const prefix = `MZB-${formatDateForBillId()}-`;
  assert.equal(generateNextBillNumber(), `${prefix}0001`);
  assert.equal(generateNextBillNumber(), `${prefix}0002`);

  // Counter lost (e.g. after restore) but bills exist: continue after the highest.
  storage.removeItem(`mezban_bill_seq_${formatDateForBillId()}`);
  createBillTransaction(100, 0, 0, 0, 100, 'UPI', null, null, 'Admin', [cart[1]]);
  const first = getBills()[0].bill.billNumber;
  storage.removeItem(`mezban_bill_seq_${formatDateForBillId()}`);
  createBillTransaction(100, 0, 0, 0, 100, 'UPI', null, null, 'Admin', [cart[1]]);
  const second = getBills()[0].bill.billNumber;
  assert.notEqual(first, second);
  assert.ok(second > first);
});

test('getBills de-duplicates by bill number and sorts newest first', () => {
  const mk = (billNumber: string, timestamp: number) => ({
    bill: { id: timestamp, billNumber, timestamp, subtotal: 1, taxRate: 0, taxAmount: 0, discountAmount: 0,
      totalAmount: 1, paymentMode: 'CASH', cashReceived: null, changeGiven: null, staffName: 'A', itemCount: 1 },
    items: []
  });
  const t1 = new Date(2026, 10, 1, 10).getTime();
  const t2 = new Date(2026, 10, 2, 10).getTime();
  storage.setItem('mezban_bills', JSON.stringify([
    mk('MZB-20261101-0001', t1),
    mk('MZB-20261102-0001', t2),
    mk('MZB-20261101-0001', t1)
  ]));
  assert.deepEqual(getBills().map((b) => b.bill.billNumber), ['MZB-20261102-0001', 'MZB-20261101-0001']);
});

// ---------- Recipe costing ----------

test('calculateRecipeCost = sum(rate × qtyUsed) + packaging, rounded to paise', () => {
  const recipe: ItemRecipe = {
    menuItemId: 1,
    packagingCost: 4,
    updatedAt: 0,
    ingredients: [
      { id: 'a', purchaseItemId: 'ru_bun', name: 'Bun', unitHint: '1 pc', rate: 10, qtyUsed: 1 },
      { id: 'b', purchaseItemId: 'ru_patty', name: 'Patty', unitHint: '1 pc', rate: 28, qtyUsed: 1.5 },
      { id: 'c', purchaseItemId: 'ru_mayo', name: 'Mayo', unitHint: '1 portion', rate: 3.333, qtyUsed: 1 }
    ]
  };
  assert.equal(calculateRecipeCost(recipe), 59.33);
});

test('calculateRecipeCost treats missing recipe and bad numbers as 0', () => {
  assert.equal(calculateRecipeCost(undefined), 0);
  const bad = {
    menuItemId: 1, updatedAt: 0, packagingCost: 'x' as unknown as number,
    ingredients: [{ id: 'a', purchaseItemId: 'p', name: 'n', unitHint: '', rate: NaN, qtyUsed: 2 }]
  };
  assert.equal(calculateRecipeCost(bad), 0);
});

// ---------- Customer khata ----------

test('customer khata: add, delete one entry, clear account (case-insensitive)', () => {
  addCustomerKhataTx('Rahman', 'UDHAAR', 850, 'burgers', '9999999999', '2026-11-03');
  addCustomerKhataTx('rahman ', 'PAYMENT', 300, 'cash');
  addCustomerKhataTx('Zaid', 'UDHAAR', 120, '');
  const list = loadCustomerKhata();
  assert.equal(list.length, 3);

  const rahmanBalance = list
    .filter((t) => t.customerName.toLowerCase() === 'rahman')
    .reduce((s, t) => s + (t.type === 'UDHAAR' ? t.amount : -t.amount), 0);
  assert.equal(rahmanBalance, 550);

  deleteCustomerKhataTx(list.find((t) => t.customerName === 'Zaid')!.id);
  assert.equal(loadCustomerKhata().length, 2);

  clearCustomerAccount('RAHMAN');
  assert.equal(loadCustomerKhata().length, 0);
});

// ---------- Staff khata ----------

test('staff khata: entries are stored as a plain list; month clear is per staff', () => {
  addStaffKhataEntry(7, 'Imran', 'ADVANCE', 500, '', '2026-11-03');
  addStaffKhataEntry(7, 'Imran', 'FOOD', 80, '', '2026-10-30');
  addStaffKhataEntry(8, 'Salim', 'ADVANCE', 200, '', '2026-11-04');

  const all = loadStaffKhata();
  // Baseline for Phase 1: loadStaffKhata returns an ARRAY. SalesScreen reads
  // `.entries` (Array.prototype.entries, a function) and `.salaryPayments`
  // (undefined) from it and guards each with Array.isArray, so staff khata
  // and salary costs both come out as 0 in net profit.
  assert.ok(Array.isArray(all));
  const asObj = all as unknown as { entries?: unknown; salaryPayments?: unknown };
  assert.equal(Array.isArray(asObj.entries), false);
  assert.equal(asObj.salaryPayments, undefined);

  clearStaffMonthKhata(7, '2026-11');
  assert.deepEqual(loadStaffKhata().map((e) => [e.staffId, e.dateStr]).sort(), [[7, '2026-10-30'], [8, '2026-11-04']]);
});
