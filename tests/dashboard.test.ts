// Phase 6b: Home dashboard numbers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildDashboardSummary, greetingFor } from '../src/dashboard/summary';
import { summarizeSales, makePeriod, filterBillsInPeriod } from '../src/finance/profit';
import type { BillWithItems, PaymentMode } from '../src/types';

// Mon 29 Dec 2025, 20:30 local time.
const NOW = new Date(2025, 11, 29, 20, 30).getTime();
const at = (day: number, h: number, m = 0) => new Date(2025, 11, day, h, m).getTime();

let seq = 0;
function bill(ts: number, total: number, mode: PaymentMode, items: [string, number, number][] = [], extra: Partial<BillWithItems['bill']> = {}): BillWithItems {
  seq += 1;
  return {
    bill: {
      id: seq, billNumber: `MZB-${seq}`, timestamp: ts, subtotal: total, taxRate: 0, taxAmount: 0, discountAmount: 0,
      totalAmount: total, paymentMode: mode, cashReceived: null, changeGiven: null, staffName: 'Admin', itemCount: items.length, ...extra
    },
    items: items.map(([itemName, quantity, lineTotal], i) => ({ id: i, billId: seq, itemId: i, itemName, quantity, unitPrice: lineTotal / quantity, lineTotal }))
  };
}

const bills = [
  bill(at(29, 9), 100.1, 'CASH', [['Tea', 4, 60], ['Samosa', 2, 40.1]]),
  bill(at(29, 13), 200.2, 'UPI', [['Biryani', 1, 180], ['tea', 1, 20.2]]),
  bill(at(29, 19), 50, 'CUSTOMER_KHATA', [['Samosa', 2, 50]]),
  bill(at(29, 20), 30, 'STAFF_KHATA', [['Tea', 2, 30]]),
  bill(at(29, 20, 10), 70, 'OTHER', [['Lassi', 1, 70]]),
  // yesterday: one before 20:30, one after
  bill(at(28, 12), 300, 'CASH'),
  bill(at(28, 22), 1000, 'CASH'),
  // six days ago and eight days ago (outside the 7-day bars)
  bill(at(23, 12), 400, 'UPI'),
  bill(at(21, 12), 999, 'UPI')
];

const base = { bills, refunds: [], customerKhata: [], closedDays: new Set<string>(), now: NOW };

test("today's total, count and payment split match the Sales screen's own summary", () => {
  const s = buildDashboardSummary(base);
  const period = makePeriod({ filter: 'today', now: new Date(NOW) });
  const sales = summarizeSales(filterBillsInPeriod(bills, period));
  assert.equal(s.todayKey, '2025-12-29');
  assert.equal(s.billCount, sales.count);
  assert.equal(s.gross, sales.grossCollected);
  assert.equal(s.gross, 450.3);
  assert.deepEqual(s.split, { cash: 100.1, upi: 200.2, khata: 80, other: 70 });
  assert.equal(s.split.cash, sales.cash);
  assert.equal(s.split.upi, sales.upi);
  assert.equal(s.split.khata + s.split.other, sales.other, 'khata + other = the Sales screen "other"');
  assert.equal(s.averageBill, 90.06);
});

test('refunds made today are shown and subtracted for the net figure', () => {
  const s = buildDashboardSummary({ ...base, refunds: [{ dateKey: '2025-12-29', amount: 50.15 }, { dateKey: '2025-12-28', amount: 999 }] });
  assert.equal(s.refunds, 50.15);
  assert.equal(s.net, 400.15);
  assert.equal(s.gross, 450.3, 'gross is not changed by refunds');
});

test('the comparison uses yesterday up to the same time of day', () => {
  const s = buildDashboardSummary(base);
  assert.equal(s.yesterdaySameTime, 300);
  assert.equal(s.changePct, 50);
  const none = buildDashboardSummary({ ...base, bills: bills.filter((b) => new Date(b.bill.timestamp).getDate() !== 28) });
  assert.equal(none.changePct, null, 'no percentage when yesterday had nothing');
});

test('seven day bars end today and skip older days', () => {
  const s = buildDashboardSummary(base);
  assert.equal(s.last7Days.length, 7);
  assert.equal(s.last7Days[0].dateKey, '2025-12-23');
  assert.equal(s.last7Days[0].total, 400);
  assert.equal(s.last7Days[5].total, 1300);
  assert.deepEqual(s.last7Days[6], { dateKey: '2025-12-29', label: 'Mon', total: 450.3, isToday: true });
  assert.ok(!s.last7Days.some((d) => d.total === 999));
});

test('top items group names case-insensitively and sort by quantity', () => {
  const s = buildDashboardSummary(base);
  assert.deepEqual(s.topItems.map((i) => [i.name, i.qty]), [['Tea', 7], ['Samosa', 4], ['Biryani', 1], ['Lassi', 1]]);
  assert.equal(s.topItems[0].amount, 110.2);
});

test('recent bills are the newest five, from any day', () => {
  const s = buildDashboardSummary(base);
  assert.equal(s.recentBills.length, 5);
  assert.equal(s.recentBills[0].bill.timestamp, at(29, 20, 10));
  const quiet = buildDashboardSummary({ ...base, bills: bills.filter((b) => new Date(b.bill.timestamp).getDate() !== 29) });
  assert.equal(quiet.recentBills[0].bill.timestamp, at(28, 22), 'falls back to earlier days');
  assert.equal(quiet.billCount, 0);
  assert.equal(quiet.averageBill, 0);
});

test('khata due follows the Customer Khata tab: per customer (name ignoring case/space), positives only', () => {
  const s = buildDashboardSummary({
    ...base,
    customerKhata: [
      { customerName: 'Rahul', type: 'UDHAAR', amount: 300 },
      { customerName: ' rahul ', type: 'PAYMENT', amount: 100 },
      { customerName: 'Asha', type: 'UDHAAR', amount: 50 },
      { customerName: 'Asha', type: 'PAYMENT', amount: 80 }, // overpaid: not counted as due
      { customerName: 'Vik', type: 'UDHAAR', amount: 25.5 }
    ]
  });
  assert.equal(s.khataDue, 225.5);
  assert.equal(s.khataCustomersDue, 2);
});

test('day status: closed today, and the latest earlier day with bills that was never closed', () => {
  assert.equal(buildDashboardSummary(base).unclosedDay, '2025-12-28');
  const s = buildDashboardSummary({ ...base, closedDays: new Set(['2025-12-28', '2025-12-29']) });
  assert.equal(s.todayClosed, true);
  assert.equal(s.unclosedDay, '2025-12-23', 'days without bills are skipped');
  const all = buildDashboardSummary({ ...base, closedDays: new Set(['2025-12-28', '2025-12-23']) });
  assert.equal(all.unclosedDay, null, 'older than 7 days is not flagged');
  assert.equal(all.todayClosed, false);
});

test('broken entries do not crash the dashboard', () => {
  const s = buildDashboardSummary({
    ...base,
    bills: [...bills, null as unknown as BillWithItems, { bill: undefined } as unknown as BillWithItems],
    customerKhata: [null as never, { customerName: 5 as unknown as string, type: 'UDHAAR', amount: 1 }],
    refunds: [null as never]
  });
  assert.equal(s.gross, 450.3);
  assert.equal(s.khataDue, 0);
});

test('greeting follows the time of day', () => {
  assert.equal(greetingFor(at(29, 8)), 'Good morning');
  assert.equal(greetingFor(at(29, 14)), 'Good afternoon');
  assert.equal(greetingFor(at(29, 21)), 'Good evening');
  assert.equal(greetingFor(at(29, 1)), 'Good evening', 'late-night shift');
});
