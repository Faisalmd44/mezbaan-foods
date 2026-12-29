// Phase 4c: expense book.
import { storage, resetEnv } from './support/browserEnv';
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { setStorageAdapter, browserStorageAdapter } from '../src/data/persistence';
import { KEYS } from '../src/data/keys';
import { loadExpenses, addExpense, updateExpense, deleteExpense, validateExpense, cashExpensesOn } from '../src/expenses/expenses';
import { computeProfit, makePeriod } from '../src/finance/profit';
import { loadAuditLog } from '../src/audit/audit';
import { can, PIN_REQUIRED } from '../src/auth/permissions';
import { exportAppDataJSON, restoreAppDataJSON } from '../src/data/storage';
import { mapDoc, rebuildDoc } from '../src/data/sqlite/mapping';
import { SPEC_BY_KEY } from '../src/data/sqlite/schema';

beforeEach(() => {
  resetEnv();
  setStorageAdapter(browserStorageAdapter);
});

const NOW = new Date(2026, 10, 18, 15);
const base = { bills: [], recipes: {}, menuSources: [], staffKhata: [], salaryPayments: [], purchaseLedger: {} };
const profit = (filter: 'today' | 'week' | 'month' | 'all', extra: Record<string, unknown>) =>
  computeProfit({ ...base, period: makePeriod({ filter, now: NOW }), overheadByMonth: {}, ...extra } as any);

test('existing monthly overhead is carried over once as monthly fixed entries (old data kept)', () => {
  storage.setItem(KEYS.OVERHEAD_BY_MONTH, JSON.stringify({ '2026-11': '15000', '2026-10': '', '2026-09': '12000.5' }));
  const list = loadExpenses();
  assert.deepEqual(list.map((e) => [e.kind, e.month, e.amount, e.category, e.carriedOver]), [
    ['monthly', '2026-11', 15000, 'OTHER', true],
    ['monthly', '2026-09', 12000.5, 'OTHER', true]
  ]);
  assert.equal(loadExpenses().length, 2, 'not carried over twice');
  assert.ok(storage.getItem(KEYS.OVERHEAD_BY_MONTH), 'old overhead left untouched');
  assert.equal(loadAuditLog().find((e) => e.action === 'expense.carryOver')!.amount, 27000.5);
});

test('carried-over overhead gives exactly the same profit as before, in every view', () => {
  const overheadByMonth = { '2026-11': '15000', '2026-10': '12000' };
  storage.setItem(KEYS.OVERHEAD_BY_MONTH, JSON.stringify(overheadByMonth));
  const expenses = loadExpenses();
  for (const f of ['today', 'week', 'month', 'all'] as const) {
    const old = profit(f, { overheadByMonth });
    const neu = profit(f, { expenses });
    assert.deepEqual([neu.overhead, neu.dayExpenses, neu.netProfit], [old.overhead, 0, old.netProfit], f);
  }
});

test('day expenses count in every view that includes their date; monthly fixed only in Month / All', () => {
  const expenses = [
    { kind: 'dated', dateKey: '2026-11-18', amount: 950, category: 'GAS', method: 'CASH' },
    { kind: 'dated', dateKey: '2026-11-16', amount: 200, category: 'TRANSPORT', method: 'UPI' },
    { kind: 'dated', dateKey: '2026-11-02', amount: 1200, category: 'REPAIRS', method: 'CASH' },
    { kind: 'dated', dateKey: '2026-10-30', amount: 500, category: 'WATER', method: 'CASH' },
    { kind: 'monthly', dateKey: '2026-11-01', month: '2026-11', amount: 15000, category: 'RENT' }
  ];
  const r = (f: any) => { const p = profit(f, { expenses }); return [p.dayExpenses, p.overhead, p.netProfit]; };
  assert.deepEqual(r('today'), [950, 0, -950]);
  assert.deepEqual(r('week'), [1150, 0, -1150]);       // 16–22 Nov
  assert.deepEqual(r('month'), [2350, 15000, -17350]);
  assert.deepEqual(r('all'), [2850, 15000, -17850]);
});

test('validation gives clear reasons', () => {
  const ok = { kind: 'dated' as const, dateKey: '2026-11-18', amount: 950, category: 'GAS' as const, note: '', method: 'CASH' as const };
  assert.equal(validateExpense(ok, '2026-11-18'), null);
  assert.equal(validateExpense({ ...ok, amount: 0 }, '2026-11-18'), 'Amount must be more than ₹0');
  assert.equal(validateExpense({ ...ok, category: 'OTHER' }, '2026-11-18'), 'Write a note for "Other"');
  assert.equal(validateExpense({ ...ok, dateKey: '2026-11-19' }, '2026-11-18'), 'The date cannot be in the future');
  assert.equal(validateExpense({ ...ok, method: undefined }, '2026-11-18'), 'Choose Cash or UPI');
  assert.equal(validateExpense({ ...ok, kind: 'monthly', month: '' }, '2026-11-18'), 'Choose a month');
  assert.equal(validateExpense({ ...ok, category: 'RAW_MATERIAL' as any }, '2026-11-18'), 'Choose a category');
});

test('add, edit and delete are recorded; edit keeps who added it', () => {
  const today = new Date();
  const dk = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  const a = addExpense({ kind: 'dated', dateKey: dk, amount: 950, category: 'GAS', note: 'cylinder', method: 'CASH' });
  assert.equal(a.ok, true);
  const id = (a as any).expense.id;
  assert.equal(cashExpensesOn(dk), 950);

  const u = updateExpense(id, { kind: 'monthly', month: dk.slice(0, 7), amount: 15000, category: 'RENT', note: '' });
  assert.equal(u.ok, true);
  const e = loadExpenses().find((x) => x.id === id)!;
  assert.deepEqual([e.kind, e.month, e.method, e.byName, e.amount], ['monthly', dk.slice(0, 7), undefined, 'Admin', 15000]);
  assert.equal(cashExpensesOn(dk), 0, 'monthly fixed is not cash out of the drawer');

  assert.equal(deleteExpense(id), true);
  assert.equal(loadExpenses().length, 0);
  assert.deepEqual(loadAuditLog().map((x) => x.action).filter((x) => x.startsWith('expense.')), ['expense.add', 'expense.edit', 'expense.delete']);
});

test('cashier can add; editing / deleting is Admin with PIN', () => {
  assert.equal(can({ role: 'CASHIER', isActive: true }, 'expenses.add'), true);
  assert.equal(can({ role: 'CASHIER', isActive: true }, 'expenses.manage'), false);
  assert.equal(can({ role: 'WORKER', isActive: true }, 'expenses.add'), false);
  assert.equal(PIN_REQUIRED.has('expenses.manage'), true);
  assert.equal(PIN_REQUIRED.has('expenses.add'), false);
});

test('expenses are in backups and SQLite', () => {
  addExpense({ kind: 'dated', dateKey: '2026-11-18', amount: 950, category: 'GAS', note: '', method: 'CASH' });
  const backup = exportAppDataJSON();
  assert.equal(JSON.parse(backup).expenses.length, 1);
  storage.setItem(KEYS.EXPENSES, '[]');
  assert.equal(restoreAppDataJSON(backup).ok, true);
  assert.equal(loadExpenses()[0].amount, 950);
  const spec = SPEC_BY_KEY.get(KEYS.EXPENSES)!;
  const rows = mapDoc(spec, loadExpenses())!;
  assert.equal(JSON.stringify(rebuildDoc(spec, rows.map((x) => ({ raw_json: x.raw })))), JSON.stringify(loadExpenses()));
});

test('only day expenses paid in cash come out of the cash drawer', () => {
  storage.setItem(KEYS.EXPENSES, JSON.stringify([
    { id: 'a', kind: 'dated', dateKey: '2026-11-01', amount: 950, category: 'GAS', note: '', method: 'CASH', createdAt: 0, byStaffId: null, byName: 'x' },
    { id: 'b', kind: 'dated', dateKey: '2026-11-01', amount: 300, category: 'TRANSPORT', note: '', method: 'UPI', createdAt: 0, byStaffId: null, byName: 'x' },
    { id: 'c', kind: 'monthly', dateKey: '2026-11-01', month: '2026-11', amount: 15000, category: 'RENT', note: '', createdAt: 0, byStaffId: null, byName: 'x' },
    { id: 'd', kind: 'dated', dateKey: '2026-11-02', amount: 80, category: 'WATER', note: '', method: 'CASH', createdAt: 0, byStaffId: null, byName: 'x' }
  ]));
  assert.equal(cashExpensesOn('2026-11-01'), 950);
});
