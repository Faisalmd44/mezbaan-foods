// Phase 4e: daily closing.
import { storage, resetEnv } from './support/browserEnv';
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { setStorageAdapter, browserStorageAdapter } from '../src/data/persistence';
import { KEYS } from '../src/data/keys';
import {
  cashBreakdown, expectedCash, closeDay, reopenDay, isDayClosed, suggestedOpening, markAfterCloseSale, loadClosings, closingFor
} from '../src/closing/dailyClosing';
import { allowChangeOn, canChangeNowOn, allowSaleNow } from '../src/closing/guards';
import { authController } from '../src/auth/authController';
import { resetSession } from '../src/auth/session';
import { migratePlainPins, setStaffPin } from '../src/auth/credentials';
import { saveStaffList, getStaffList, exportAppDataJSON, restoreAppDataJSON } from '../src/data/storage';
import { savePurchaseLedger } from '../src/utils/dailyPurchase';
import { loadAuditLog } from '../src/audit/audit';
import { can, PIN_REQUIRED } from '../src/auth/permissions';
import { toDateKey } from '../src/finance/profit';

beforeEach(() => {
  resetEnv();
  setStorageAdapter(browserStorageAdapter);
  resetSession();
});

const D = '2026-11-18';
const ts = (h: number) => new Date(2026, 10, 18, h).getTime();
const bill = (no: string, total: number, mode: string, h = 13) => ({
  bill: { id: ts(h), billNumber: no, timestamp: ts(h), subtotal: total, taxRate: 0, taxAmount: 0, discountAmount: 0, totalAmount: total,
    paymentMode: mode, cashReceived: null, changeGiven: null, staffName: 'Admin', itemCount: 1 },
  items: []
});

/** A day with every kind of cash movement. */
function busyDay() {
  storage.setItem(KEYS.BILLS, JSON.stringify([
    bill('MZB-1', 357, 'CASH'), bill('MZB-2', 200, 'UPI'), bill('MZB-3', 150, 'CUSTOMER_KHATA'), bill('MZB-4', 100, 'STAFF_KHATA'),
    { ...bill('MZB-0', 999, 'CASH'), bill: { ...bill('MZB-0', 999, 'CASH').bill, timestamp: new Date(2026, 10, 17, 13).getTime() } } // other day
  ]));
  storage.setItem(KEYS.CUSTOMER_KHATA, JSON.stringify([
    { id: 1, customerName: 'Rahman', type: 'PAYMENT', amount: 300, description: '', dateStr: D, timestamp: 1, paymentMode: 'CASH' },
    { id: 2, customerName: 'Zaid', type: 'PAYMENT', amount: 120, description: '', dateStr: D, timestamp: 2, paymentMode: 'UPI' },
    { id: 3, customerName: 'Aman', type: 'PAYMENT', amount: 50, description: 'Refund RF-x', dateStr: D, timestamp: 3, refundNumber: 'RF-x' }, // credit, not cash
    { id: 4, customerName: 'Rahman', type: 'UDHAAR', amount: 150, description: '', dateStr: D, timestamp: 4 }
  ]));
  storage.setItem(KEYS.REFUNDS, JSON.stringify([
    { refundNumber: 'RF-1', billNumber: 'MZB-1', timestamp: ts(15), dateKey: D, amount: 57, tax: 0, method: 'CASH', reason: 'x', byStaffId: 1, byName: 'Admin' },
    { refundNumber: 'RF-2', billNumber: 'MZB-2', timestamp: ts(15), dateKey: D, amount: 20, tax: 0, method: 'UPI', reason: 'x', byStaffId: 1, byName: 'Admin' }
  ]));
  storage.setItem(KEYS.EXPENSES, JSON.stringify([
    { id: 'e1', kind: 'dated', dateKey: D, amount: 950, category: 'GAS', note: '', method: 'CASH', createdAt: 0, byStaffId: null, byName: 'x' },
    { id: 'e2', kind: 'dated', dateKey: D, amount: 80, category: 'TRANSPORT', note: '', method: 'UPI', createdAt: 0, byStaffId: null, byName: 'x' },
    { id: 'e3', kind: 'monthly', dateKey: '2026-11-01', month: '2026-11', amount: 15000, category: 'RENT', note: '', createdAt: 0, byStaffId: null, byName: 'x' }
  ]));
  savePurchaseLedger({ [D]: {
    p_onion: { itemId: 'p_onion', qty: 5, rate: 60 },                                              // cash 300
    p_chicken_boneless: { itemId: 'p_chicken_boneless', qty: 4, rate: 280, paidBy: 'CREDIT' },      // not cash
    p_maida: { itemId: 'p_maida', qty: 2, rate: 40, paidBy: 'UPI' }                                  // UPI 80
  } });
  storage.setItem(KEYS.SUPPLIER_PAYMENTS, JSON.stringify([
    { id: 'sp1', supplierId: 's', dateKey: D, amount: 1000, method: 'CASH', note: '', byName: 'x', createdAt: 0 },
    { id: 'sp2', supplierId: 's', dateKey: D, amount: 500, method: 'UPI', note: '', byName: 'x', createdAt: 0 }
  ]));
  storage.setItem(KEYS.STAFF_KHATA, JSON.stringify([
    { id: 1, staffId: 7, staffName: 'Imran', type: 'ADVANCE', amount: 500, description: '', dateStr: D, timestamp: 1 },
    { id: 2, staffId: 7, staffName: 'Imran', type: 'FOOD', amount: 100, description: '', dateStr: D, timestamp: 2 }
  ]));
  storage.setItem(KEYS.SALARY_PAYMENTS, JSON.stringify([{ id: 's1', staffId: 8, month: '2026-10', netPaid: 9000, paidDate: D }]));
}

test('cash breakdown counts only cash movements of that day', () => {
  busyDay();
  const b = cashBreakdown(D);
  assert.deepEqual(b, {
    cashSales: 357, cashKhataPayments: 300, cashRefunds: 57, cashExpenses: 950, cashPurchases: 300,
    cashSupplierPayments: 1000, staffAdvances: 500, salaryPayments: 9000,
    upiIn: 320, upiOut: 20 + 80 + 500 + 80, billsCount: 4
  });
  // 20000 + 357 + 300 − 57 − 950 − 300 − 1000 − 500 − 9000
  assert.equal(expectedCash(20000, b), 8850);
});

test('closing: difference shown; note required above ₹50; can\'t close twice or a future day', () => {
  busyDay();
  assert.deepEqual(closeDay({ dateKey: D, openingCash: 20000, countedCash: 8780, today: D }), { ok: false, error: 'Cash is short by ₹70.00. Write a note to close the day.' });
  const r = closeDay({ dateKey: D, openingCash: 20000, countedCash: 8780, note: 'gave change wrongly', today: D });
  assert.equal(r.ok, true);
  const c = (r as any).closing;
  assert.deepEqual([c.expectedCash, c.countedCash, c.difference, c.closedBy], [8850, 8780, -70, 'Admin']);
  assert.equal(isDayClosed(D), true);
  assert.deepEqual(closeDay({ dateKey: D, openingCash: 0, countedCash: 0, today: D }), { ok: false, error: 'This day is already closed' });
  assert.deepEqual(closeDay({ dateKey: '2026-11-19', openingCash: 0, countedCash: 0, today: D }), { ok: false, error: 'A future day cannot be closed' });
  assert.equal(closeDay({ dateKey: '2026-11-17', openingCash: 0, countedCash: 1030, today: D }).ok, true, '≤ ₹50 off needs no note');
  assert.ok(loadAuditLog().some((e) => e.action === 'day.close' && e.target === D));
});

test('starting cash = last close\'s counted cash; a gap is flagged', () => {
  closeDay({ dateKey: '2026-11-17', openingCash: 5000, countedCash: 5000, today: D });
  assert.deepEqual(suggestedOpening(D), { amount: 5000, lastClosed: '2026-11-17', gap: false });
  assert.deepEqual(suggestedOpening('2026-11-20'), { amount: 5000, lastClosed: '2026-11-17', gap: true });
  assert.deepEqual(suggestedOpening('2026-11-10'), { amount: null, gap: false });
});

test('reopen needs a reason; the day can be closed again; history keeps both', () => {
  closeDay({ dateKey: D, openingCash: 0, countedCash: 0, today: D });
  assert.deepEqual(reopenDay(D, ' '), { ok: false, error: 'Write why the day is being reopened' });
  assert.equal(reopenDay(D, 'missed an expense').ok, true);
  assert.equal(isDayClosed(D), false);
  assert.equal(closeDay({ dateKey: D, openingCash: 0, countedCash: 0, today: D }).ok, true);
  assert.equal(loadClosings().length, 2);
  assert.equal(closingFor(D)!.status, 'closed');
  assert.ok(loadAuditLog().some((e) => e.action === 'day.reopen'));
});

test('sales after closing are marked on that day\'s closing', () => {
  closeDay({ dateKey: D, openingCash: 0, countedCash: 0, today: D });
  markAfterCloseSale(D, 'MZB-9');
  assert.deepEqual(closingFor(D)!.afterCloseSales, ['MZB-9']);
  assert.ok(loadAuditLog().some((e) => e.action === 'bill.afterClose' && e.target === 'MZB-9'));
});

test('permissions: Admin or cashier close; reopen and closed-day changes are Admin with PIN', () => {
  assert.equal(can({ role: 'CASHIER', isActive: true }, 'day.close'), true);
  assert.equal(can({ role: 'CASHIER', isActive: true }, 'day.reopen'), false);
  assert.equal(can({ role: 'CASHIER', isActive: true }, 'closed.day.edit'), false);
  assert.equal(PIN_REQUIRED.has('day.reopen') && PIN_REQUIRED.has('closed.day.edit'), true);
  assert.equal(PIN_REQUIRED.has('day.close'), false);
});

test('closed day lock: cashier needs Admin approval; one approval covers 2 minutes of edits', async () => {
  saveStaffList([
    { id: 1, name: 'Admin', pin: '1234', role: 'ADMIN', isActive: true },
    { id: 2, name: 'Cashier 1', pin: '0000', role: 'CASHIER', isActive: true }
  ]);
  await migratePlainPins();
  await setStaffPin(1, '7391', false);
  await setStaffPin(2, '5050', false);
  const c = authController; // guards use the shared controller
  const clock = { t: Date.now() };
  c.now = () => clock.t;
  c.start(getStaffList(), 2);
  await c.submitLogin('5050'); // cashier signed in

  const today = toDateKey(Date.now());
  assert.equal(await allowChangeOn(today, 'x'), true, 'open day: no prompt');
  closeDay({ dateKey: today, openingCash: 0, countedCash: 0, today });

  // Keystroke edits: first one asks and is dropped.
  assert.equal(canChangeNowOn(today, 'changing purchases'), false);
  assert.equal(c.getState().prompt?.approvers[0].name, 'Admin');
  await c.submitPrompt('7391');
  assert.equal(canChangeNowOn(today, 'changing purchases'), true, 'approved for 2 minutes');
  const sale = await allowSaleNow();
  assert.deepEqual(sale, { ok: true, afterClose: true, dateKey: today });

  clock.t += 3 * 60_000;
  const ask = allowChangeOn(today, 'deleting a khata entry');
  assert.ok(c.getState().prompt, 'asks again after 2 minutes');
  c.cancelPrompt();
  assert.equal(await ask, false);
  c.now = () => Date.now();
});

test('closings are in backups and restore', () => {
  closeDay({ dateKey: D, openingCash: 100, countedCash: 100, today: D });
  const backup = exportAppDataJSON();
  assert.equal(JSON.parse(backup).dayClosings.length, 1);
  storage.removeItem(KEYS.DAY_CLOSINGS);
  assert.equal(restoreAppDataJSON(backup).ok, true);
  assert.equal(isDayClosed(D), true);
});

