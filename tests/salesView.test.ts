// Phase 6c: Sales screen data, moved out of SalesScreen.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { billsInScope, filterLedger, newestFirst, refundedByBill, scopeTotals, weekDays } from '../src/sales/salesView';
import { summarizeSales } from '../src/finance/profit';
import type { BillWithItems, PaymentMode } from '../src/types';

// Wed 31 Dec 2025, 18:00. Week = Mon 29 Dec .. Sun 4 Jan.
const NOW = new Date(2025, 11, 31, 18, 0);
const at = (y: number, m: number, d: number, h = 12) => new Date(y, m, d, h).getTime();

let seq = 0;
function bill(ts: number, total: number, mode: PaymentMode, extra: Partial<BillWithItems['bill']> = {}, items: string[] = []): BillWithItems {
  seq += 1;
  return {
    bill: {
      id: seq, billNumber: `MZB-${seq}`, timestamp: ts, subtotal: total, taxRate: 0, taxAmount: 0, discountAmount: 0,
      totalAmount: total, paymentMode: mode, cashReceived: null, changeGiven: null, staffName: 'Admin', itemCount: items.length, ...extra
    },
    items: items.map((itemName, i) => ({ id: i, billId: seq, itemId: i, itemName, quantity: 1, unitPrice: 1, lineTotal: 1 }))
  };
}

const bills = [
  bill(at(2025, 11, 31, 9), 100.1, 'CASH', { customerName: 'Rahul' }, ['Masala Tea']),
  bill(at(2025, 11, 31, 11), 200.2, 'UPI', { staffName: 'Cashier 1' }, ['Veg Burger']),
  bill(at(2025, 11, 29), 50, 'CUSTOMER_KHATA'),
  bill(at(2025, 11, 28), 70, 'OTHER'), // Sunday: last week
  bill(at(2025, 11, 2), 999, 'CASH'), // earlier this month
  bill(at(2025, 10, 30), 5, 'UPI') // last month
];

test('periods: today, Monday-to-Sunday week, calendar month, all time; a picked day wins', () => {
  const nums = (f: Parameters<typeof billsInScope>[1], day: string | null = null) => billsInScope(bills, f, day, NOW).map((b) => b.bill.totalAmount);
  assert.deepEqual(nums('today'), [100.1, 200.2]);
  assert.deepEqual(nums('week'), [100.1, 200.2, 50]);
  assert.deepEqual(nums('month'), [100.1, 200.2, 50, 70, 999]);
  assert.equal(nums('all').length, 6);
  assert.deepEqual(nums('all', '2025-12-28'), [70]);
});

test('broken bill entries are skipped instead of crashing', () => {
  const withJunk = [...bills, null as unknown as BillWithItems, {} as BillWithItems];
  assert.equal(billsInScope(withJunk, 'all', null, NOW).length, 6);
});

test('week bars: Monday first, future days marked, totals in paise-safe rupees', () => {
  const w = weekDays(bills, NOW);
  assert.deepEqual(w.map((d) => d.dayName), ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']);
  assert.equal(w[0].dateKey, '2025-12-29');
  assert.equal(w[0].total, 50);
  assert.equal(w[2].total, 300.3);
  assert.equal(w[2].count, 2);
  assert.equal(w[2].isToday, true);
  assert.deepEqual(w.map((d) => d.isFuture), [false, false, false, true, true, true, true]);
  assert.equal(w[3].dayOfMonth, 1, 'crosses into January');
});

test('totals match summarizeSales and split khata from other', () => {
  const scoped = billsInScope(bills, 'month', null, NOW);
  const t = scopeTotals(scoped);
  const s = summarizeSales(scoped);
  assert.equal(t.total, s.grossCollected);
  assert.equal(t.cash, s.cash);
  assert.equal(t.upi, s.upi);
  assert.equal(t.khata + t.other, s.other);
  assert.equal(t.khata, 50);
  assert.equal(t.count, 5);
  assert.equal(t.average, 283.86);
  assert.deepEqual(scopeTotals([]), { total: 0, count: 0, average: 0, cash: 0, upi: 0, khata: 0, other: 0 });
});

test('ledger search covers customer, bill number, staff and dish names; payment filter is exact', () => {
  const nums = (pay: Parameters<typeof filterLedger>[1], q: string) => filterLedger(bills, pay, q).map((b) => b.bill.billNumber);
  assert.deepEqual(nums('ALL', 'rahul'), ['MZB-1']);
  assert.deepEqual(nums('ALL', 'cashier'), ['MZB-2']);
  assert.deepEqual(nums('ALL', 'burger'), ['MZB-2']);
  assert.deepEqual(nums('ALL', 'mzb-3'), ['MZB-3']);
  assert.deepEqual(nums('UPI', ''), ['MZB-2', 'MZB-6']);
  assert.deepEqual(nums('CASH', 'burger'), []);
  assert.equal(nums('ALL', '  ').length, 6);
});

test('newest first, without changing the input', () => {
  const copy = [...bills];
  assert.deepEqual(newestFirst(bills).map((b) => b.bill.billNumber), ['MZB-2', 'MZB-1', 'MZB-3', 'MZB-4', 'MZB-5', 'MZB-6']);
  assert.deepEqual(bills, copy);
});

test('refunds are added up per bill', () => {
  const m = refundedByBill([
    { billNumber: 'MZB-1', amount: 10.1 },
    { billNumber: 'MZB-1', amount: 20.2 },
    { billNumber: 'MZB-2', amount: 5 },
    null as never
  ]);
  assert.equal(m.get('MZB-1'), 30.3);
  assert.equal(m.get('MZB-2'), 5);
  assert.equal(m.get('MZB-3'), undefined);
});
