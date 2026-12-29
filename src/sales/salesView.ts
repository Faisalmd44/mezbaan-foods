/**
 * Sales screen data (Phase 6c). Moved out of SalesScreen so it is tested;
 * the rules are the same as before:
 * - periods use the same Monday-to-Sunday week and local dates as profit.ts,
 * - the bill search matches customer, bill number, staff and item names.
 */
import type { BillWithItems, PaymentMode } from '../types';
import { filterBillsInPeriod, makePeriod, toDateKey, weekDateKeys } from '../finance/profit';
import { fromPaise, toPaise } from '../finance/money';

export type DateRangeFilter = 'today' | 'week' | 'month' | 'all';

export const PERIOD_LABEL: Record<DateRangeFilter, string> = {
  today: 'Today',
  week: 'This week',
  month: 'This month',
  all: 'All time',
};

export interface WeekDay {
  dateKey: string;
  /** "Mon" */
  dayName: string;
  /** "29" */
  dayOfMonth: number;
  isToday: boolean;
  isFuture: boolean;
  total: number;
  count: number;
}

const DAY_NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

/** Bill totals for each day of the current Monday-to-Sunday week. */
export function weekDays(bills: BillWithItems[], now: Date = new Date()): WeekDay[] {
  const todayKey = toDateKey(now);
  const byDay = new Map<string, { p: number; n: number }>();
  for (const b of bills) {
    if (!b?.bill) continue;
    const k = toDateKey(Number(b.bill.timestamp) || 0);
    const row = byDay.get(k) ?? { p: 0, n: 0 };
    row.p += toPaise(b.bill.totalAmount);
    row.n += 1;
    byDay.set(k, row);
  }
  return weekDateKeys(now).map((dateKey, i) => {
    const row = byDay.get(dateKey);
    return {
      dateKey,
      dayName: DAY_NAMES[i],
      dayOfMonth: Number(dateKey.slice(8, 10)),
      isToday: dateKey === todayKey,
      isFuture: dateKey > todayKey,
      total: fromPaise(row?.p ?? 0),
      count: row?.n ?? 0,
    };
  });
}

/** Bills in the chosen period; a selected day overrides the period. */
export function billsInScope(bills: BillWithItems[], filter: DateRangeFilter, selectedDayKey: string | null, now: Date = new Date()): BillWithItems[] {
  const valid = bills.filter((b) => b && b.bill);
  return filterBillsInPeriod(valid, makePeriod({ filter, selectedDayKey, now }));
}

export type LedgerPaymentFilter = 'ALL' | PaymentMode;

/** Payment filter + free-text search (customer, bill number, staff, item names). */
export function filterLedger(bills: BillWithItems[], payment: LedgerPaymentFilter, query: string): BillWithItems[] {
  const q = query.trim().toLowerCase();
  return bills.filter((item) => {
    const b = item.bill;
    if (payment !== 'ALL' && b.paymentMode !== payment) return false;
    if (!q) return true;
    const fields = [b.customerName, b.billNumber, b.staffName].map((s) => String(s ?? '').toLowerCase());
    if (fields.some((f) => f.includes(q))) return true;
    return Array.isArray(item.items) && item.items.some((i) => String(i.itemName ?? '').toLowerCase().includes(q));
  });
}

/** Newest first. */
export function newestFirst(bills: BillWithItems[]): BillWithItems[] {
  return [...bills].sort((a, b) => Number(b.bill.timestamp) - Number(a.bill.timestamp));
}

export interface ScopeTotals {
  total: number;
  count: number;
  average: number;
  cash: number;
  upi: number;
  khata: number;
  other: number;
}

export function scopeTotals(bills: BillWithItems[]): ScopeTotals {
  let t = 0, cash = 0, upi = 0, khata = 0, other = 0;
  for (const { bill } of bills) {
    const p = toPaise(bill.totalAmount);
    t += p;
    if (bill.paymentMode === 'CASH') cash += p;
    else if (bill.paymentMode === 'UPI') upi += p;
    else if (bill.paymentMode === 'CUSTOMER_KHATA' || bill.paymentMode === 'STAFF_KHATA') khata += p;
    else other += p;
  }
  return {
    total: fromPaise(t),
    count: bills.length,
    average: bills.length ? fromPaise(Math.round(t / bills.length)) : 0,
    cash: fromPaise(cash),
    upi: fromPaise(upi),
    khata: fromPaise(khata),
    other: fromPaise(other),
  };
}

/** Refunded amount per bill number. */
export function refundedByBill(refunds: { billNumber: string; amount: number }[]): Map<string, number> {
  const p = new Map<string, number>();
  for (const r of refunds) {
    if (!r || !r.billNumber) continue;
    p.set(r.billNumber, (p.get(r.billNumber) ?? 0) + toPaise(r.amount));
  }
  return new Map([...p].map(([k, v]) => [k, fromPaise(v)]));
}

/** How many bills the ledger shows at first, and per "Show more" tap. */
export const LEDGER_PAGE = 50;
