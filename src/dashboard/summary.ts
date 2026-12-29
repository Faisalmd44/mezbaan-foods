/**
 * Home dashboard numbers (Phase 6b). Pure: every input is passed in, so the
 * rules are tested and match the Sales screen:
 * - sales = sum of bill totals dated today (same as Sales → Today),
 * - refunds count on the day they are made (Phase 4b),
 * - customer khata due = per-customer udhaar minus payments, positives only
 *   (same as Sales → Customer Khata).
 */
import type { BillWithItems } from '../types';
import { fromPaise, toPaise } from '../finance/money';
import { toDateKey } from '../finance/profit';

export interface DashboardInput {
  bills: BillWithItems[];
  refunds: { dateKey: string; amount: number }[];
  customerKhata: { customerName: string; type: string; amount: number }[];
  /** Date keys that have been closed (status 'closed'). */
  closedDays: Set<string>;
  now: number;
}

export interface PaymentSplit {
  cash: number;
  upi: number;
  khata: number;
  other: number;
}

export interface DayBar {
  dateKey: string;
  /** Short weekday, e.g. "Mon". */
  label: string;
  total: number;
  isToday: boolean;
}

export interface DashboardSummary {
  todayKey: string;
  billCount: number;
  /** Bill totals today, before refunds. */
  gross: number;
  refunds: number;
  /** gross − refunds. */
  net: number;
  averageBill: number;
  split: PaymentSplit;
  /** Bill totals yesterday up to the same time of day, for a fair comparison. */
  yesterdaySameTime: number;
  /** Percent change against yesterdaySameTime; null when yesterday had nothing. */
  changePct: number | null;
  last7Days: DayBar[];
  topItems: { name: string; qty: number; amount: number }[];
  /** Newest first, up to 5, from any day. */
  recentBills: BillWithItems[];
  khataDue: number;
  khataCustomersDue: number;
  todayClosed: boolean;
  /** Most recent earlier day with bills that was never closed (within 7 days). */
  unclosedDay: string | null;
}

const WEEKDAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function dayStart(ts: number): Date {
  const d = new Date(ts);
  d.setHours(0, 0, 0, 0);
  return d;
}

function shiftDays(d: Date, days: number): Date {
  const c = new Date(d);
  c.setDate(c.getDate() + days);
  return c;
}

export function buildDashboardSummary(input: DashboardInput): DashboardSummary {
  const { now } = input;
  const today = dayStart(now);
  const todayKey = toDateKey(today);
  const yesterday = shiftDays(today, -1);
  const yesterdayKey = toDateKey(yesterday);
  const sinceMidnight = now - today.getTime();

  const bills = input.bills.filter((b) => b && b.bill);
  const keyOf = (b: BillWithItems) => toDateKey(Number(b.bill.timestamp) || 0);

  // Totals per day for the last 7 days (and today's details).
  const dayTotalsP = new Map<string, number>();
  let grossP = 0;
  let count = 0;
  let ySameP = 0;
  const splitP: PaymentSplit = { cash: 0, upi: 0, khata: 0, other: 0 };
  const items = new Map<string, { name: string; qty: number; amountP: number }>();
  const billDays = new Set<string>();

  for (const entry of bills) {
    const b = entry.bill;
    const key = keyOf(entry);
    const totalP = toPaise(b.totalAmount);
    billDays.add(key);
    dayTotalsP.set(key, (dayTotalsP.get(key) ?? 0) + totalP);
    if (key === yesterdayKey && Number(b.timestamp) - yesterday.getTime() <= sinceMidnight) ySameP += totalP;
    if (key !== todayKey) continue;
    count += 1;
    grossP += totalP;
    if (b.paymentMode === 'CASH') splitP.cash += totalP;
    else if (b.paymentMode === 'UPI') splitP.upi += totalP;
    else if (b.paymentMode === 'CUSTOMER_KHATA' || b.paymentMode === 'STAFF_KHATA') splitP.khata += totalP;
    else splitP.other += totalP;
    for (const it of entry.items ?? []) {
      const name = String(it.itemName ?? '').trim();
      if (!name) continue;
      const k = name.toLowerCase();
      const row = items.get(k) ?? { name, qty: 0, amountP: 0 };
      row.qty += Number(it.quantity) || 0;
      row.amountP += toPaise(it.lineTotal);
      items.set(k, row);
    }
  }

  let refundsP = 0;
  for (const r of input.refunds) if (r && r.dateKey === todayKey) refundsP += toPaise(r.amount);

  const last7Days: DayBar[] = [];
  for (let i = 6; i >= 0; i--) {
    const d = shiftDays(today, -i);
    const key = toDateKey(d);
    last7Days.push({ dateKey: key, label: WEEKDAY[d.getDay()], total: fromPaise(dayTotalsP.get(key) ?? 0), isToday: i === 0 });
  }

  const topItems = [...items.values()]
    .sort((a, b) => b.qty - a.qty || b.amountP - a.amountP || a.name.localeCompare(b.name))
    .slice(0, 5)
    .map((r) => ({ name: r.name, qty: r.qty, amount: fromPaise(r.amountP) }));

  const recentBills = [...bills].sort((a, b) => Number(b.bill.timestamp) - Number(a.bill.timestamp)).slice(0, 5);

  // Customer khata: same grouping as the Sales → Customer Khata tab.
  const balances = new Map<string, number>();
  for (const tx of input.customerKhata) {
    if (!tx || typeof tx.customerName !== 'string') continue;
    const k = tx.customerName.trim().toLowerCase();
    const sign = tx.type === 'UDHAAR' ? 1 : -1;
    balances.set(k, (balances.get(k) ?? 0) + sign * toPaise(tx.amount));
  }
  let dueP = 0;
  let dueCustomers = 0;
  for (const v of balances.values()) {
    if (v > 0) {
      dueP += v;
      dueCustomers += 1;
    }
  }

  let unclosedDay: string | null = null;
  for (let i = 1; i <= 7; i++) {
    const key = toDateKey(shiftDays(today, -i));
    if (billDays.has(key) && !input.closedDays.has(key)) {
      unclosedDay = key;
      break;
    }
  }

  const gross = fromPaise(grossP);
  const ySame = fromPaise(ySameP);
  return {
    todayKey,
    billCount: count,
    gross,
    refunds: fromPaise(refundsP),
    net: fromPaise(grossP - refundsP),
    averageBill: count ? fromPaise(Math.round(grossP / count)) : 0,
    split: { cash: fromPaise(splitP.cash), upi: fromPaise(splitP.upi), khata: fromPaise(splitP.khata), other: fromPaise(splitP.other) },
    yesterdaySameTime: ySame,
    changePct: ySameP > 0 ? Math.round(((grossP - ySameP) / ySameP) * 100) : null,
    last7Days,
    topItems,
    recentBills,
    khataDue: fromPaise(dueP),
    khataCustomersDue: dueCustomers,
    todayClosed: input.closedDays.has(todayKey),
    unclosedDay,
  };
}

/** "Good morning" until 12, "Good afternoon" until 17, then "Good evening". */
export function greetingFor(ts: number): string {
  const h = new Date(ts).getHours();
  if (h < 12 && h >= 4) return 'Good morning';
  if (h >= 12 && h < 17) return 'Good afternoon';
  return 'Good evening';
}
