// Phase 4e: daily closing (approved rules).
//
// Expected cash = starting cash
//   + cash sales (bills paid CASH) + cash khata payments received
//   − cash refunds − cash day expenses − cash purchases − cash supplier payments
//   − staff advances − salary payments (salary is counted as cash for now)
// UPI totals are shown for checking only.
//
// Closing: counted cash is entered; the difference is shown; a note is
// required if it is more than ₹50 either way. Admin or cashier can close.
// A closed day is locked: changing anything dated on it, or selling after
// closing on that day, needs Admin approval (see guards.ts). Reopening needs an Admin PIN.
import { readJson, writeJson } from '../data/persistence';
import { KEYS } from '../data/keys';
import { getBills } from '../data/storage';
import { appendAudit } from '../audit/audit';
import { getSessionActor } from '../auth/session';
import { fromPaise, toPaise } from '../finance/money';
import { toDateKey } from '../finance/profit';
import { loadCustomerKhata } from '../utils/customerKhata';
import { loadStaffKhata } from '../utils/staffKhata';
import { loadSalaryPayments } from '../data/payroll';
import { loadRefunds } from '../refunds/refunds';
import { loadExpenses } from '../expenses/expenses';
import { cashPurchasesOn, cashSupplierPaymentsOn, loadSupplierPayments } from '../suppliers/suppliers';
import { loadPurchaseLedger } from '../utils/dailyPurchase';

export const NOTE_REQUIRED_ABOVE = 50;

export interface CashBreakdown {
  cashSales: number;
  cashKhataPayments: number;
  cashRefunds: number;
  cashExpenses: number;
  cashPurchases: number;
  cashSupplierPayments: number;
  staffAdvances: number;
  salaryPayments: number;
  /** For checking only (not cash). */
  upiIn: number;
  upiOut: number;
  billsCount: number;
}

export interface DayClosing {
  id: string;
  dateKey: string;
  status: 'closed' | 'reopened';
  openingCash: number;
  breakdown: CashBreakdown;
  expectedCash: number;
  countedCash: number;
  /** counted − expected (negative = short) */
  difference: number;
  note: string;
  closedAt: number;
  closedBy: string;
  reopenedAt?: number;
  reopenedBy?: string;
  reopenReason?: string;
  /** Bills made on this day after it was closed (with Admin approval). */
  afterCloseSales: string[];
}

export function loadClosings(): DayClosing[] {
  const l = readJson<unknown>(KEYS.DAY_CLOSINGS, []);
  return Array.isArray(l) ? (l as DayClosing[]) : [];
}

/** Latest closing record for a day (closed or reopened). */
export function closingFor(dateKey: string, all = loadClosings()): DayClosing | undefined {
  return all.filter((c) => c.dateKey === dateKey).sort((a, b) => b.closedAt - a.closedAt)[0];
}

export function isDayClosed(dateKey: string | undefined | null, all = loadClosings()): boolean {
  if (!dateKey) return false;
  return closingFor(dateKey, all)?.status === 'closed';
}

const sum = (xs: number[]) => xs.reduce((s, x) => s + x, 0);

export function cashBreakdown(dateKey: string): CashBreakdown {
  const bills = getBills().filter((b) => toDateKey(b.bill.timestamp) === dateKey);
  const cust = loadCustomerKhata().filter((t) => t.dateStr === dateKey && t.type === 'PAYMENT');
  const refunds = loadRefunds().filter((r) => r.dateKey === dateKey);
  const expenses = loadExpenses().filter((e) => e.kind === 'dated' && e.dateKey === dateKey);
  const supplierPays = loadSupplierPayments().filter((p) => p.dateKey === dateKey);
  const ledgerDay = loadPurchaseLedger()[dateKey] || {};
  const P = toPaise;
  return {
    cashSales: fromPaise(sum(bills.filter((b) => b.bill.paymentMode === 'CASH').map((b) => P(b.bill.totalAmount)))),
    cashKhataPayments: fromPaise(sum(cust.filter((t) => t.paymentMode === 'CASH').map((t) => P(t.amount)))),
    cashRefunds: fromPaise(sum(refunds.filter((r) => r.method === 'CASH').map((r) => P(r.amount)))),
    cashExpenses: fromPaise(sum(expenses.filter((e) => e.method === 'CASH').map((e) => P(e.amount)))),
    cashPurchases: cashPurchasesOn(dateKey),
    cashSupplierPayments: cashSupplierPaymentsOn(dateKey),
    staffAdvances: fromPaise(sum(loadStaffKhata().filter((e) => e.dateStr === dateKey && e.type === 'ADVANCE').map((e) => P(e.amount)))),
    salaryPayments: fromPaise(sum(loadSalaryPayments().filter((p) => p.paidDate === dateKey).map((p) => P(p.netPaid)))),
    upiIn: fromPaise(
      sum(bills.filter((b) => b.bill.paymentMode === 'UPI').map((b) => P(b.bill.totalAmount)))
      + sum(cust.filter((t) => t.paymentMode === 'UPI').map((t) => P(t.amount)))
    ),
    upiOut: fromPaise(
      sum(refunds.filter((r) => r.method === 'UPI').map((r) => P(r.amount)))
      + sum(expenses.filter((e) => e.method === 'UPI').map((e) => P(e.amount)))
      + sum(supplierPays.filter((p) => p.method === 'UPI').map((p) => P(p.amount)))
      + sum(Object.values(ledgerDay).filter((e) => e?.paidBy === 'UPI').map((e) => Math.round((Number(e.qty) || 0) * P(e.rate))))
    ),
    billsCount: bills.length
  };
}

export function expectedCash(openingCash: number, b: CashBreakdown): number {
  const P = toPaise;
  return fromPaise(
    P(openingCash) + P(b.cashSales) + P(b.cashKhataPayments)
    - P(b.cashRefunds) - P(b.cashExpenses) - P(b.cashPurchases) - P(b.cashSupplierPayments)
    - P(b.staffAdvances) - P(b.salaryPayments)
  );
}

function prevDay(dateKey: string): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  return toDateKey(new Date(y, m - 1, d - 1, 12));
}

/**
 * Starting cash for a day: the cash counted at the last close, if that close
 * was the day before. Otherwise it must be entered (gap = days not closed).
 */
export function suggestedOpening(dateKey: string, all = loadClosings()): { amount: number | null; lastClosed?: string; gap: boolean } {
  const last = all.filter((c) => c.status === 'closed' && c.dateKey < dateKey).sort((a, b) => b.dateKey.localeCompare(a.dateKey) || b.closedAt - a.closedAt)[0];
  if (!last) return { amount: null, gap: false };
  return { amount: last.countedCash, lastClosed: last.dateKey, gap: last.dateKey !== prevDay(dateKey) };
}

export type CloseResult = { ok: true; closing: DayClosing } | { ok: false; error: string };

export function closeDay(input: { dateKey: string; openingCash: number; countedCash: number; note?: string; today?: string }): CloseResult {
  const today = input.today ?? toDateKey(Date.now());
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.dateKey)) return { ok: false, error: 'Choose a day' };
  if (input.dateKey > today) return { ok: false, error: 'A future day cannot be closed' };
  const all = loadClosings();
  if (isDayClosed(input.dateKey, all)) return { ok: false, error: 'This day is already closed' };
  if (!Number.isFinite(input.openingCash) || input.openingCash < 0) return { ok: false, error: 'Enter the starting cash (₹0 or more)' };
  if (!Number.isFinite(input.countedCash) || input.countedCash < 0) return { ok: false, error: 'Enter the cash you counted (₹0 or more)' };
  const breakdown = cashBreakdown(input.dateKey);
  const expected = expectedCash(input.openingCash, breakdown);
  const difference = fromPaise(toPaise(input.countedCash) - toPaise(expected));
  const note = (input.note ?? '').trim();
  if (Math.abs(difference) > NOTE_REQUIRED_ABOVE && !note) {
    return { ok: false, error: `Cash is ${difference < 0 ? 'short' : 'extra'} by ₹${Math.abs(difference).toFixed(2)}. Write a note to close the day.` };
  }
  const actor = getSessionActor();
  const previous = closingFor(input.dateKey, all);
  const closing: DayClosing = {
    id: `close_${input.dateKey}_${Date.now()}`,
    dateKey: input.dateKey,
    status: 'closed',
    openingCash: fromPaise(toPaise(input.openingCash)),
    breakdown,
    expectedCash: expected,
    countedCash: fromPaise(toPaise(input.countedCash)),
    difference,
    note,
    closedAt: Date.now(),
    closedBy: actor ? actor.name : 'Admin',
    afterCloseSales: previous?.afterCloseSales ?? []
  };
  writeJson(KEYS.DAY_CLOSINGS, [closing, ...all]);
  appendAudit('day.close', { target: input.dateKey, amount: closing.countedCash, details: { expected, difference, note, reclose: Boolean(previous) } });
  return { ok: true, closing };
}

/** Admin only (PIN checked by the caller). */
export function reopenDay(dateKey: string, reason: string): CloseResult {
  if (!reason.trim()) return { ok: false, error: 'Write why the day is being reopened' };
  const all = loadClosings();
  const cur = closingFor(dateKey, all);
  if (!cur || cur.status !== 'closed') return { ok: false, error: 'This day is not closed' };
  const actor = getSessionActor();
  const updated: DayClosing = { ...cur, status: 'reopened', reopenedAt: Date.now(), reopenedBy: actor ? actor.name : 'Admin', reopenReason: reason.trim() };
  writeJson(KEYS.DAY_CLOSINGS, all.map((c) => (c.id === cur.id ? updated : c)));
  appendAudit('day.reopen', { target: dateKey, details: { reason: reason.trim() } });
  return { ok: true, closing: updated };
}

/** Records that a bill was made on a day after it was closed. */
export function markAfterCloseSale(dateKey: string, billNumber: string): void {
  const all = loadClosings();
  const cur = closingFor(dateKey, all);
  if (!cur) return;
  writeJson(KEYS.DAY_CLOSINGS, all.map((c) => (c.id === cur.id ? { ...c, afterCloseSales: [...c.afterCloseSales, billNumber] } : c)));
  appendAudit('bill.afterClose', { target: billNumber, details: { day: dateKey } });
}
