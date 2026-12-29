// Phase 4b: refunds.
import { storage, resetEnv } from './support/browserEnv';
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { setStorageAdapter, browserStorageAdapter } from '../src/data/persistence';
import { KEYS } from '../src/data/keys';
import { createRefund, loadRefunds, refundableAmount, findBill, refundTotalsFor } from '../src/refunds/refunds';
import { createBillTransaction, getBills, saveMenuItems, exportAppDataJSON, restoreAppDataJSON } from '../src/data/storage';
import { recordCustomerKhataSale, recordStaffFoodSale, resetKhataModeCache } from '../src/khata/khataRevenue';
import { loadCustomerKhata } from '../src/utils/customerKhata';
import { loadStaffKhata } from '../src/utils/staffKhata';
import { loadAuditLog } from '../src/audit/audit';
import { computeProfit, computeStaffCost, makePeriod, filterBillsInPeriod } from '../src/finance/profit';
import { can, PIN_REQUIRED } from '../src/auth/permissions';
import { mapDoc, rebuildDoc } from '../src/data/sqlite/mapping';
import { SPEC_BY_KEY } from '../src/data/sqlite/schema';

beforeEach(() => {
  resetEnv();
  setStorageAdapter(browserStorageAdapter);
  resetKhataModeCache();
});

const lines = [
  { itemId: 1, name: 'Chicken Zinger Burger', unitPrice: 120, quantity: 2, isVeg: false, lineTotal: 240 },
  { itemId: 2, name: 'Paneer Burger', unitPrice: 100, quantity: 1, isVeg: true, lineTotal: 100 }
];
const order = (mode: any, customer?: string) => createBillTransaction(340, 5, 17, 0, 357, mode, mode === 'CASH' ? 400 : null, mode === 'CASH' ? 43 : null, 'Admin', lines, customer);
const fakeOrder = (a: number, b: number, c: number, d: number, e: number, mode: any, f: any, g: any, h: string, l: any[], cust?: string) =>
  createBillTransaction(a, b, c, d, e, mode, f, g, h, l, cust);
const totals = { subtotal: 340, taxRate: 5, taxAmount: 17, discountAmount: 0, total: 357 };

function profitOn(day: Date, gstRegistered = false) {
  const period = makePeriod({ filter: 'today', now: day });
  return computeProfit({
    bills: filterBillsInPeriod(getBills(), period), period, recipes: {}, menuSources: [],
    staffKhata: [], salaryPayments: [], overheadByMonth: {}, purchaseLedger: {}, refunds: loadRefunds(), gstRegistered
  });
}

test('full cash refund: separate entry, bill unchanged, nothing left to refund', () => {
  const r = order('CASH');
  const billBefore = JSON.stringify(findBill(r.billNumber));
  const res = createRefund({ billNumber: r.billNumber, amount: 357, reason: 'cold food' });
  assert.equal(res.ok, true);
  const refund = (res as any).refund;
  assert.match(refund.refundNumber, /^RF-\d{8}-0001$/);
  assert.deepEqual([refund.method, refund.amount, refund.tax], ['CASH', 357, 17]);
  assert.equal(JSON.stringify(findBill(r.billNumber)), billBefore, 'bill never edited');
  assert.equal(refundableAmount(findBill(r.billNumber)!), 0);
  const again = createRefund({ billNumber: r.billNumber, amount: 1, reason: 'x' });
  assert.deepEqual(again, { ok: false, error: 'Only ₹0.00 is left to refund on this bill' });
  const a = loadAuditLog().find((e) => e.action === 'refund.create')!;
  assert.deepEqual([a.target, a.amount], [r.billNumber, 357]);
});

test('partial refunds add up and cannot exceed the bill; amount and reason are required', () => {
  const r = order('UPI');
  assert.equal(createRefund({ billNumber: r.billNumber, amount: 100, reason: 'one burger wrong' }).ok, true);
  assert.equal(createRefund({ billNumber: r.billNumber, amount: 57.5, reason: 'late' }).ok, true);
  assert.equal(refundableAmount(findBill(r.billNumber)!), 199.5);
  assert.deepEqual(createRefund({ billNumber: r.billNumber, amount: 200, reason: 'x' }), { ok: false, error: 'Only ₹199.50 is left to refund on this bill' });
  assert.deepEqual(createRefund({ billNumber: r.billNumber, amount: 0, reason: 'x' }), { ok: false, error: 'Refund amount must be more than ₹0' });
  assert.deepEqual(createRefund({ billNumber: r.billNumber, amount: 5, reason: '  ' }), { ok: false, error: 'Please write a reason for the refund' });
  assert.deepEqual(createRefund({ billNumber: 'NOPE', amount: 5, reason: 'x' }), { ok: false, error: 'Bill not found' });
  assert.deepEqual(loadRefunds().map((x) => [x.method, x.amount]), [['UPI', 57.5], ['UPI', 100]]);
  assert.match(loadRefunds()[0].refundNumber, /-0002$/);
});

test('a refund reduces revenue on the refund day, not on the bill day', () => {
  const today = new Date();
  const yesterday = new Date(Date.now() - 86_400_000);
  const y = yesterday;
  const ymd = `${y.getFullYear()}${String(y.getMonth() + 1).padStart(2, '0')}${String(y.getDate()).padStart(2, '0')}`;
  const ts = new Date(y.getFullYear(), y.getMonth(), y.getDate(), 13).getTime();
  storage.setItem(KEYS.BILLS, JSON.stringify([{
    bill: { id: ts, billNumber: `MZB-${ymd}-0001`, timestamp: ts, subtotal: 340, taxRate: 5, taxAmount: 17, discountAmount: 0,
      totalAmount: 357, paymentMode: 'CASH', cashReceived: 400, changeGiven: 43, staffName: 'Admin', itemCount: 3 },
    items: []
  }]));
  const bill = findBill(`MZB-${ymd}-0001`)!;
  assert.equal(createRefund({ billNumber: bill.bill.billNumber, amount: 100, reason: 'complaint' }).ok, true);

  assert.equal(profitOn(yesterday).revenue, 357, 'bill day unchanged');
  const t = profitOn(today);
  assert.deepEqual([t.revenue, t.refunds], [-100, 100]);
  assert.deepEqual(refundTotalsFor(loadRefunds(), (k) => k === loadRefunds()[0].dateKey), { total: 100, tax: 4.76, cash: 100 });
});

test('GST-registered: only the non-GST part of a refund comes off revenue', () => {
  const r = order('CASH');
  createRefund({ billNumber: r.billNumber, amount: 357, reason: 'cancelled' });
  const p = profitOn(new Date(), true);
  assert.equal(p.revenue, 0); // (357 − 17) − (357 − 17)
});

test('udhaar sale refund = credit on the customer khata (no cash out)', () => {
  saveMenuItems([]);
  recordCustomerKhataSale({ customerName: 'Rahman', totals, cartLines: lines, staffName: 'Admin', createOrder: fakeOrder });
  const sale = getBills()[0];
  const res = createRefund({ billNumber: sale.bill.billNumber, amount: 120, reason: 'one burger returned' });
  assert.equal(res.ok, true);
  assert.equal((res as any).refund.method, 'KHATA_CREDIT');
  const credit = loadCustomerKhata()[0];
  assert.deepEqual([credit.type, credit.amount, credit.customerName, credit.paymentMode], ['PAYMENT', 120, 'Rahman', undefined]);
  assert.equal(credit.refundNumber, (res as any).refund.refundNumber);
  const balance = loadCustomerKhata().reduce((s, t) => s + (t.type === 'UDHAAR' ? t.amount : -t.amount), 0);
  assert.equal(balance, 237);
  assert.equal(refundTotalsFor(loadRefunds(), () => true).cash, 0, 'no cash leaves the drawer');
});

test('staff food refund = less deducted from salary; staff cost follows', () => {
  saveMenuItems([]);
  recordStaffFoodSale({ staffId: 7, staffMemberName: 'Imran', totals, cartLines: lines, staffName: 'Admin', createOrder: fakeOrder });
  const sale = getBills()[0];
  const res = createRefund({ billNumber: sale.bill.billNumber, amount: 100, reason: 'not eaten' });
  assert.equal(res.ok, true);
  const credit = loadStaffKhata()[0];
  assert.deepEqual([credit.type, credit.amount, credit.staffId], ['FOOD', -100, 7]);
  const period = makePeriod({ filter: 'all' });
  assert.equal(computeStaffCost(loadStaffKhata(), [], period).khataCost, 257);
});

test('if the khata credit cannot be saved, the refund is not saved either', () => {
  saveMenuItems([]);
  recordCustomerKhataSale({ customerName: 'Rahman', totals, cartLines: lines, staffName: 'Admin', createOrder: fakeOrder });
  const sale = getBills()[0];
  storage.failOnKey = KEYS.CUSTOMER_KHATA;
  const res = createRefund({ billNumber: sale.bill.billNumber, amount: 50, reason: 'x' });
  storage.failOnKey = null;
  assert.equal(res.ok, false);
  assert.match((res as any).error, /^Could not save the refund/);
  assert.deepEqual(loadRefunds(), []);
});

test('refunds are in backups, restore, and the SQLite table round-trips', () => {
  const r = order('CASH');
  createRefund({ billNumber: r.billNumber, amount: 57, reason: 'late' });
  const backup = exportAppDataJSON();
  assert.equal(JSON.parse(backup).refunds.length, 1);
  storage.removeItem(KEYS.REFUNDS);
  assert.equal(restoreAppDataJSON(backup).ok, true);
  assert.equal(loadRefunds()[0].amount, 57);
  const spec = SPEC_BY_KEY.get(KEYS.REFUNDS)!;
  const rows = mapDoc(spec, loadRefunds())!;
  assert.equal(rows[0].rowKey, loadRefunds()[0].refundNumber);
  assert.equal(JSON.stringify(rebuildDoc(spec, rows.map((x) => ({ raw_json: x.raw })))), JSON.stringify(loadRefunds()));
});

test('only Admin can refund, and it always asks for a PIN', () => {
  assert.equal(can({ role: 'ADMIN', isActive: true }, 'refund'), true);
  assert.equal(can({ role: 'CASHIER', isActive: true }, 'refund'), false);
  assert.equal(PIN_REQUIRED.has('refund'), true);
});
