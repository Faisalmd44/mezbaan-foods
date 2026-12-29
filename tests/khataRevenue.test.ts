// Phase 4a: khata sales counted as revenue on the day of the sale.
import { storage, resetEnv } from './support/browserEnv';
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { setStorageAdapter, browserStorageAdapter } from '../src/data/persistence';
import { KEYS } from '../src/data/keys';
import {
  getKhataRevenueMode, resetKhataModeCache, buildConversionPlan, applyConversion,
  recordCustomerKhataSale, recordStaffFoodSale, recordManualKhataEntry, parseItemsSummary
} from '../src/khata/khataRevenue';
import { getBills, createBillTransaction, saveMenuItems } from '../src/data/storage';
import { loadCustomerKhata, deleteCustomerKhataTx, clearCustomerAccount } from '../src/utils/customerKhata';
import { loadStaffKhata, deleteStaffKhataEntry } from '../src/utils/staffKhata';
import { loadAuditLog } from '../src/audit/audit';
import { computeProfit, makePeriod, filterBillsInPeriod } from '../src/finance/profit';
import type { BillWithItems, MenuItem } from '../src/types';

beforeEach(() => {
  resetEnv();
  setStorageAdapter(browserStorageAdapter);
  resetKhataModeCache();
});

const MENU: MenuItem[] = [
  { id: 1, categoryId: 1, name: 'Chicken Zinger Burger', price: 120, isVeg: false, isAvailable: true, sortOrder: 0, stockQuantity: 10 },
  { id: 2, categoryId: 1, name: 'Paneer Burger', price: 100, isVeg: true, isAvailable: true, sortOrder: 1, stockQuantity: 10 }
];
const at = (d: number, h = 13) => new Date(2026, 10, d, h).getTime();

function bill(no: string, ts: number, total: number, mode: string, items: any[]): BillWithItems {
  return {
    bill: { id: ts, billNumber: no, timestamp: ts, subtotal: total, taxRate: 0, taxAmount: 0, discountAmount: 0,
      totalAmount: total, paymentMode: mode as any, cashReceived: null, changeGiven: null, staffName: 'Admin', itemCount: 1 },
    items
  };
}

/** A device with records from the old way of counting khata. */
function legacyDevice() {
  storage.setItem(KEYS.DB_VERSION, '8');
  saveMenuItems(MENU);
  storage.setItem(KEYS.CATEGORIES, JSON.stringify([{ id: 1, name: 'Burgers', displayOrder: 1 }]));
  storage.setItem(KEYS.BILLS, JSON.stringify([
    bill('MZB-20261103-0001', at(3), 220, 'CASH', [
      { id: 1, billId: 1, itemId: 1, itemName: 'Chicken Zinger Burger', quantity: 1, unitPrice: 120, lineTotal: 120 },
      { id: 2, billId: 1, itemId: 2, itemName: 'Paneer Burger', quantity: 1, unitPrice: 100, lineTotal: 100 }
    ]),
    // Payment from Rahman on 20 Nov, counted as a sale the old way.
    bill('KHT-20261120-4821', at(20), 300, 'UPI', [{ id: 3, billId: 2, itemId: 99999, itemName: 'Khata Recovery (Rahman)', quantity: 1, unitPrice: 300, lineTotal: 300 }]),
    // Old AI "khata" bill saved as CASH, item names lost.
    bill('MZB-20261105-0002', at(5, 18), 240, 'CASH', [{ id: 4, billId: 3, quantity: 2 }])
  ]));
  storage.setItem(KEYS.CUSTOMER_KHATA, JSON.stringify([
    { id: 11, customerName: 'Rahman', type: 'PAYMENT', amount: 300, description: 'Payment Received (UPI)', dateStr: '2026-11-20', timestamp: at(20) },
    // POS udhaar on 4 Nov: 2 Zinger + 1 Paneer = 340, charged 357 (5% GST).
    { id: 12, customerName: 'Rahman', type: 'UDHAAR', amount: 357, description: 'Chicken Zinger Burger x2, Paneer Burger x1', dateStr: '2026-11-04', timestamp: at(4) },
    // Manual udhaar, no items.
    { id: 13, customerName: 'Zaid', type: 'UDHAAR', amount: 150, description: 'Food Udhaar', dateStr: '2026-10-28', timestamp: new Date(2026, 9, 28, 14).getTime() },
    // Old AI entry for the CASH bill above.
    { id: 'ai-x', customerName: 'Aman', type: 'DEBIT', amount: 240, note: 'Chicken Zinger Burger x2', date: '2026-11-05', createdAt: at(5, 18) + 2000 }
  ]));
  storage.setItem(KEYS.STAFF_KHATA, JSON.stringify([
    { id: 21, staffId: 7, staffName: 'Imran', type: 'FOOD', amount: 100, description: 'Paneer Burger x1', dateStr: '2026-11-06', timestamp: at(6) },
    { id: 22, staffId: 7, staffName: 'Imran', type: 'ADVANCE', amount: 500, description: 'Cash Advance', dateStr: '2026-11-06', timestamp: at(6) }
  ]));
}

const fakeOrder = (subtotal: number, taxRate: number, taxAmount: number, discount: number, total: number, mode: any,
  cash: number | null, change: number | null, staffName: string, lines: any[], customer?: string) =>
  createBillTransaction(subtotal, taxRate, taxAmount, discount, total, mode, cash, change, staffName, lines, customer);

const lines = [
  { itemId: 1, name: 'Chicken Zinger Burger', unitPrice: 120, quantity: 2, isVeg: false, lineTotal: 240 },
  { itemId: 2, name: 'Paneer Burger', unitPrice: 100, quantity: 1, isVeg: true, lineTotal: 100 }
];
const totals = { subtotal: 340, taxRate: 5, taxAmount: 17, discountAmount: 0, total: 357 };

// ---------- mode ----------

test('a device with nothing old to convert counts khata sales on the sale day right away', () => {
  assert.equal(getKhataRevenueMode(), 'sale');
  assert.equal(storage.getItem(KEYS.KHATA_REVENUE_MODE), 'sale');
});

test('old records: stays on the old way until the Admin converts', () => {
  legacyDevice();
  assert.equal(getKhataRevenueMode(), 'payment');
  // Old way still works: payment makes a recovery bill, udhaar makes none.
  recordManualKhataEntry({ customerName: 'Zaid', type: 'PAYMENT', amount: 50, description: 'Payment Received', paymentMode: 'CASH', staffName: 'Admin' });
  recordCustomerKhataSale({ customerName: 'Zaid', totals, cartLines: lines, staffName: 'Admin', createOrder: fakeOrder });
  assert.equal(getBills().filter((b) => b.bill.billNumber.startsWith('KHT-')).length, 2);
  assert.equal(getBills().filter((b) => b.bill.paymentMode === 'CUSTOMER_KHATA').length, 0);
});

// ---------- plan ----------

test('review lists exactly what will change, with sales per month before and after', () => {
  legacyDevice();
  const p = buildConversionPlan();
  assert.equal(p.isEmpty, false);
  assert.deepEqual(p.removeRecoveryBills.map((r) => [r.billNumber, r.amount, r.paymentMode]), [['KHT-20261120-4821', 300, 'UPI']]);
  assert.deepEqual(p.udhaarToSales.map((r) => [r.customer, r.date, r.amount, r.itemsMatched]), [
    ['Rahman', '2026-11-04', 357, true],
    ['Zaid', '2026-10-28', 150, false]
  ]);
  assert.deepEqual(p.staffFoodToSales.map((r) => [r.staff, r.amount, r.itemsMatched]), [['Imran', 100, true]]);
  assert.deepEqual(p.aiCashBillsToKhata.map((r) => [r.billNumber, r.customer]), [['MZB-20261105-0002', 'Aman']]);
  assert.deepEqual(p.monthly, [
    { month: '2026-10', before: 0, after: 150 },
    { month: '2026-11', before: 760, after: 917 } // 220 + 300 + 240 → 220 + 240 + 357 + 100
  ]);
  assert.deepEqual(p.totals, { before: 760, after: 1067 });
  assert.equal(storage.getItem(KEYS.BILLS)!.includes('KHT-'), true, 'review changes nothing');
});

test('menu summaries become proper lines; extra charged amount is shown as tax', () => {
  assert.deepEqual(parseItemsSummary('Chicken Zinger Burger x2, paneer burger x1', MENU)!.map((l) => [l.item.id, l.qty]), [[1, 2], [2, 1]]);
  assert.equal(parseItemsSummary('Momos x1', MENU), null);
  legacyDevice();
  applyConversion();
  const b = getBills().find((x) => x.bill.customerName === 'Rahman' && x.bill.paymentMode === 'CUSTOMER_KHATA')!;
  assert.deepEqual(b.items.map((i) => [i.itemId, i.quantity, i.lineTotal]), [[1, 2, 240], [2, 1, 100]]);
  assert.deepEqual([b.bill.subtotal, b.bill.taxAmount, b.bill.taxRate, b.bill.totalAmount], [340, 17, 5, 357]);
  assert.equal(new Date(b.bill.timestamp).getDate(), 4, 'on the udhaar date');
  assert.match(b.bill.billNumber, /^KHS-20261104-0001$/);
});

// ---------- apply ----------

test('conversion: all records updated together; links, modes and archive are kept', () => {
  legacyDevice();
  const r = applyConversion();
  assert.equal(r.ok, true);
  assert.equal(getKhataRevenueMode(), 'sale');

  const bills = getBills();
  assert.equal(bills.some((b) => b.bill.billNumber.startsWith('KHT-')), false, 'recovery bill removed');
  assert.equal(bills.length, 5); // MZB, AI (relabelled), KHS ×2, STF
  const ai = bills.find((b) => b.bill.billNumber === 'MZB-20261105-0002')!;
  assert.equal(ai.bill.paymentMode, 'CUSTOMER_KHATA');
  assert.equal(ai.bill.cashReceived, null);
  assert.deepEqual(ai.items.map((i) => [i.itemId, i.itemName, i.quantity]), [[1, 'Chicken Zinger Burger', 2]]);
  const stf = bills.find((b) => b.bill.billNumber.startsWith('STF-'))!;
  assert.equal(stf.bill.paymentMode, 'STAFF_KHATA');
  assert.equal(stf.bill.customerName, 'Imran');

  const cust = loadCustomerKhata();
  assert.equal(cust.find((t) => t.id === 11)!.paymentMode, 'UPI', 'payment now knows how it was paid');
  assert.ok(cust.filter((t) => t.type === 'UDHAAR').every((t) => t.billNumber), 'every udhaar linked to its sale');
  assert.equal(cust.find((t) => String(t.id) === 'ai-x')!.billNumber, 'MZB-20261105-0002');
  assert.equal(loadStaffKhata().find((e) => e.id === 21)!.billNumber, stf.bill.billNumber);
  assert.equal(loadStaffKhata().find((e) => e.id === 22)!.billNumber, undefined, 'advances are not sales');

  const archive = JSON.parse(storage.getItem(KEYS.KHATA_CONVERSION_ARCHIVE)!);
  assert.deepEqual(archive[0].bills.map((b: any) => b.bill.billNumber).sort(), ['KHT-20261120-4821', 'MZB-20261105-0002']);
  const audit = loadAuditLog().find((e) => e.action === 'khata.conversion')!;
  assert.equal(audit.amount, 307);
  assert.equal(buildConversionPlan().isEmpty, true, 'nothing left to convert');
});

test('after conversion, profit counts the udhaar sale and its recipe cost on the sale day', () => {
  legacyDevice();
  storage.setItem(KEYS.ITEM_RECIPES, JSON.stringify({ 1: { menuItemId: 1, ingredients: [{ id: 'a', rate: 40, qtyUsed: 1 }], packagingCost: 2, updatedAt: 0 } }));
  applyConversion();
  const period = makePeriod({ filter: 'today', now: new Date(2026, 10, 4, 20) });
  const p = computeProfit({
    bills: filterBillsInPeriod(getBills(), period), period,
    recipes: JSON.parse(storage.getItem(KEYS.ITEM_RECIPES)!), menuSources: [MENU],
    staffKhata: [], salaryPayments: [], overheadByMonth: {}, purchaseLedger: {}
  });
  assert.equal(p.revenue, 357);
  assert.equal(p.recipeMakingCost, 84); // 2 × (40 + 2)
});

test('a write failure during conversion undoes everything', () => {
  legacyDevice();
  const before = storage.dump();
  storage.failOnKey = KEYS.KHATA_REVENUE_MODE; // written last
  const r = applyConversion();
  storage.failOnKey = null;
  assert.equal(r.ok, false);
  assert.deepEqual(storage.dump(), before);
  assert.ok(loadAuditLog().some((e) => e.action === 'khata.conversion.failed'));
});

// ---------- new way (after conversion) ----------

test('new khata sale = bill with items + linked udhaar; payment = balance only, no bill', () => {
  saveMenuItems(MENU);
  recordCustomerKhataSale({ customerName: 'Rahman', phone: '999', totals, cartLines: lines, staffName: 'Cashier 1', createOrder: fakeOrder });
  const sale = getBills()[0];
  assert.equal(sale.bill.paymentMode, 'CUSTOMER_KHATA');
  assert.equal(sale.bill.totalAmount, 357);
  assert.equal(loadCustomerKhata()[0].billNumber, sale.bill.billNumber);

  recordManualKhataEntry({ customerName: 'Rahman', type: 'PAYMENT', amount: 200, description: 'Payment Received', paymentMode: 'UPI', staffName: 'Cashier 1' });
  assert.equal(getBills().length, 1, 'no recovery bill');
  const pay = loadCustomerKhata()[0];
  assert.deepEqual([pay.type, pay.amount, pay.paymentMode, pay.billNumber], ['PAYMENT', 200, 'UPI', undefined]);
});

test('manual udhaar becomes a sale on its date; staff food becomes a staff-khata sale', () => {
  saveMenuItems(MENU);
  recordManualKhataEntry({ customerName: 'Zaid', type: 'UDHAAR', amount: 80, description: 'Tea & snacks', dateStr: '2026-11-02', paymentMode: 'CASH', staffName: 'Admin' });
  const b = getBills()[0];
  assert.match(b.bill.billNumber, /^KHS-20261102-/);
  assert.equal(b.items[0].itemName, 'Khata: Tea & snacks');
  recordStaffFoodSale({ staffId: 7, staffMemberName: 'Imran', totals, cartLines: lines, staffName: 'Admin', createOrder: fakeOrder });
  const s = getBills().find((x) => x.bill.paymentMode === 'STAFF_KHATA')!;
  assert.equal(s.bill.customerName, 'Imran');
  assert.equal(loadStaffKhata()[0].billNumber, s.bill.billNumber);
});

test('deleting an udhaar / staff-food entry removes its sale; clearing a settled account keeps the sales', () => {
  saveMenuItems(MENU);
  recordCustomerKhataSale({ customerName: 'Rahman', totals, cartLines: lines, staffName: 'Admin', createOrder: fakeOrder });
  recordCustomerKhataSale({ customerName: 'Zaid', totals, cartLines: lines, staffName: 'Admin', createOrder: fakeOrder });
  recordStaffFoodSale({ staffId: 7, staffMemberName: 'Imran', totals, cartLines: lines, staffName: 'Admin', createOrder: fakeOrder });
  assert.equal(getBills().length, 3);

  deleteCustomerKhataTx(loadCustomerKhata().find((t) => t.customerName === 'Rahman')!.id);
  assert.equal(getBills().length, 2);
  deleteStaffKhataEntry(loadStaffKhata()[0].id);
  assert.equal(getBills().length, 1);
  clearCustomerAccount('Zaid');
  assert.equal(getBills().length, 1, 'sale stays when an account is cleared');
});
