// Phase 4c: expense book (approved rules).
//
// - Categories: rent, gas, electricity, water, repairs, transport, marketing,
//   other (note required). Raw materials and packaging are NOT expenses here:
//   they are counted through recipe cost, so listing them would count them twice.
// - Day expenses (kind 'dated'): date + CASH/UPI; count in every profit view
//   that includes the date; cash ones come out of expected cash at daily closing.
// - Monthly fixed (kind 'monthly'): count in Month and All Time only, like the
//   old "Fixed Expense". Existing monthly overhead is carried over as these.
// - Cashier can add; editing or deleting needs an Admin PIN (checked by the screen).
import { kv, readJson, writeJson } from '../data/persistence';
import { KEYS } from '../data/keys';
import { loadOverheadByMonth } from '../data/overhead';
import { appendAudit } from '../audit/audit';
import { getSessionActor } from '../auth/session';
import { fromPaise, toPaise } from '../finance/money';
import { toDateKey } from '../finance/profit';

export const EXPENSE_CATEGORIES = ['RENT', 'GAS', 'ELECTRICITY', 'WATER', 'REPAIRS', 'TRANSPORT', 'MARKETING', 'OTHER'] as const;
export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number];

export const CATEGORY_LABEL: Record<ExpenseCategory, string> = {
  RENT: 'Rent', GAS: 'Gas', ELECTRICITY: 'Electricity', WATER: 'Water', REPAIRS: 'Repairs',
  TRANSPORT: 'Transport', MARKETING: 'Marketing', OTHER: 'Other'
};

export interface Expense {
  id: string;
  kind: 'dated' | 'monthly';
  /** dated: the day. monthly: first day of the month (for sorting). */
  dateKey: string;
  /** monthly only: YYYY-MM */
  month?: string;
  amount: number;
  category: ExpenseCategory;
  note: string;
  /** dated only */
  method?: 'CASH' | 'UPI';
  createdAt: number;
  byStaffId: number | null;
  byName: string;
  updatedAt?: number;
  /** Carried over from the old monthly "Fixed Expense". */
  carriedOver?: boolean;
}

export type ExpenseInput = {
  kind: 'dated' | 'monthly';
  dateKey?: string;
  month?: string;
  amount: number;
  category: ExpenseCategory;
  note: string;
  method?: 'CASH' | 'UPI';
};

/**
 * All expenses. The first time, existing monthly overhead values are carried
 * over as 'monthly' entries (the old overhead data is left untouched).
 */
export function loadExpenses(): Expense[] {
  if (kv.getItem(KEYS.EXPENSES) === null) carryOverOverhead();
  const list = readJson<unknown>(KEYS.EXPENSES, []);
  return Array.isArray(list) ? (list as Expense[]) : [];
}

function carryOverOverhead(): void {
  const overhead = loadOverheadByMonth();
  const entries: Expense[] = [];
  for (const [month, value] of Object.entries(overhead)) {
    const p = toPaise(value);
    if (!/^\d{4}-\d{2}$/.test(month) || p <= 0) continue;
    entries.push({
      id: `exp_carried_${month}`,
      kind: 'monthly',
      dateKey: `${month}-01`,
      month,
      amount: fromPaise(p),
      category: 'OTHER',
      note: 'Monthly fixed expense (carried over)',
      createdAt: Date.now(),
      byStaffId: null,
      byName: 'system',
      carriedOver: true
    });
  }
  entries.sort((a, b) => b.dateKey.localeCompare(a.dateKey));
  writeJson(KEYS.EXPENSES, entries);
  if (entries.length) {
    appendAudit('expense.carryOver', { actor: null, amount: fromPaise(entries.reduce((s, e) => s + toPaise(e.amount), 0)), details: { months: entries.map((e) => e.month) } });
  }
}

export function validateExpense(input: ExpenseInput, today = toDateKey(Date.now())): string | null {
  if (!(toPaise(input.amount) > 0)) return 'Amount must be more than ₹0';
  if (!EXPENSE_CATEGORIES.includes(input.category)) return 'Choose a category';
  if (input.category === 'OTHER' && !input.note.trim()) return 'Write a note for "Other"';
  if (input.kind === 'dated') {
    if (!input.dateKey || !/^\d{4}-\d{2}-\d{2}$/.test(input.dateKey)) return 'Choose a date';
    if (input.dateKey > today) return 'The date cannot be in the future';
    if (input.method !== 'CASH' && input.method !== 'UPI') return 'Choose Cash or UPI';
  } else if (!input.month || !/^\d{4}-\d{2}$/.test(input.month)) {
    return 'Choose a month';
  }
  return null;
}

function normalize(input: ExpenseInput): Pick<Expense, 'kind' | 'dateKey' | 'month' | 'amount' | 'category' | 'note' | 'method'> {
  return input.kind === 'dated'
    ? { kind: 'dated', dateKey: input.dateKey!, amount: fromPaise(toPaise(input.amount)), category: input.category, note: input.note.trim(), method: input.method }
    : { kind: 'monthly', dateKey: `${input.month}-01`, month: input.month, amount: fromPaise(toPaise(input.amount)), category: input.category, note: input.note.trim() };
}

export type ExpenseResult = { ok: true; expense: Expense } | { ok: false; error: string };

export function addExpense(input: ExpenseInput): ExpenseResult {
  const err = validateExpense(input);
  if (err) return { ok: false, error: err };
  const actor = getSessionActor();
  const expense: Expense = {
    id: `exp_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
    ...normalize(input),
    createdAt: Date.now(),
    byStaffId: actor ? actor.id : null,
    byName: actor ? actor.name : 'Admin'
  };
  writeJson(KEYS.EXPENSES, [expense, ...loadExpenses()]);
  appendAudit('expense.add', { target: CATEGORY_LABEL[expense.category], amount: expense.amount, details: { id: expense.id, kind: expense.kind, date: expense.dateKey, method: expense.method, note: expense.note } });
  return { ok: true, expense };
}

/** Admin only (PIN checked by the caller). */
export function updateExpense(id: string, input: ExpenseInput): ExpenseResult {
  const err = validateExpense(input);
  if (err) return { ok: false, error: err };
  const all = loadExpenses();
  const i = all.findIndex((e) => e.id === id);
  if (i < 0) return { ok: false, error: 'Expense not found' };
  const before = all[i];
  const { month: _m, method: _x, ...keep } = before;
  const updated: Expense = { ...keep, ...normalize(input), updatedAt: Date.now() };
  all[i] = updated;
  writeJson(KEYS.EXPENSES, all);
  appendAudit('expense.edit', {
    target: CATEGORY_LABEL[updated.category],
    amount: updated.amount,
    details: { id, from: { amount: before.amount, category: before.category, date: before.dateKey, method: before.method }, to: { amount: updated.amount, category: updated.category, date: updated.dateKey, method: updated.method } }
  });
  return { ok: true, expense: updated };
}

/** Admin only (PIN checked by the caller). */
export function deleteExpense(id: string): boolean {
  const all = loadExpenses();
  const removed = all.find((e) => e.id === id);
  if (!removed) return false;
  writeJson(KEYS.EXPENSES, all.filter((e) => e.id !== id));
  appendAudit('expense.delete', { target: CATEGORY_LABEL[removed.category], amount: removed.amount, details: { id, kind: removed.kind, date: removed.dateKey, note: removed.note } });
  return true;
}

/** Cash paid out on a day (for daily closing). */
export function cashExpensesOn(dateKey: string, all = loadExpenses()): number {
  return fromPaise(all.filter((e) => e.kind === 'dated' && e.method === 'CASH' && e.dateKey === dateKey).reduce((s, e) => s + toPaise(e.amount), 0));
}
