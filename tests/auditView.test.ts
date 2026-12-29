// Phase 6g: audit log viewer helpers (read-only).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { actionGroup, actionLabel, detailLines, filterAudit, isAlert, missingSeqs } from '../src/audit/auditView';
import type { AuditEntry } from '../src/audit/audit';

const e = (seq: number, action: string, extra: Partial<AuditEntry> = {}): AuditEntry => ({ seq, ts: 1_700_000_000_000 + seq * 1000, actorId: 1, actorName: 'Admin', action, ...extra });

const log = [
  e(1, 'auth.pins.converted', { actorName: 'system', actorId: null }),
  e(2, 'bill.create', { target: 'MZB-20251229-0001', amount: 315 }),
  e(3, 'refund.create', { target: 'MZB-20251229-0001', amount: 100, details: { reason: 'Cold fries' } }),
  e(4, 'khata.customer.udhaar', { target: 'Rahul', amount: 94.5 }),
  e(5, 'staff.edit', { target: 'Cashier 1', details: { monthlySalary: { from: 0, to: 12400 } } }),
  e(6, 'purchase.edit', { target: '2025-12-29' }),
  e(7, 'settings.change', { details: { key: 'gst' } }),
  e(8, 'stock.waste', { target: 'Onion' }),
  e(9, 'expense.delete', { amount: 500, actorName: 'Cashier 1' })
];

test('every action maps to a group; unknown actions keep their code as the label', () => {
  assert.equal(actionGroup('bill.create'), 'SALES');
  assert.equal(actionGroup('day.close'), 'SALES');
  assert.equal(actionGroup('supplier.payment.edit'), 'SPENDING');
  assert.equal(actionGroup('overhead.2025-12'), 'SPENDING');
  assert.equal(actionGroup('khata.staff.food'), 'KHATA');
  assert.equal(actionGroup('attendance.mark'), 'STAFF');
  assert.equal(actionGroup('recipe.units.edit'), 'MENU_STOCK');
  assert.equal(actionGroup('data.restore.failed'), 'SETTINGS');
  assert.equal(actionGroup('auth.locked'), 'SIGN_IN');
  assert.equal(actionGroup('something.new'), null);
  assert.equal(actionLabel('refund.create'), 'Refund');
  // Every action code written in the app has a readable label.
  for (const code of ['auth.admin.setup', 'auth.approval', 'auth.denied', 'auth.locked', 'auth.login', 'auth.login.failed', 'auth.pin.changed', 'auth.pin.reset', 'auth.pins.converted', 'auth.switch',
    'bill.afterClose', 'bill.create', 'bill.delete', 'data.restore', 'data.restore.failed', 'day.close', 'day.reopen', 'expense.add', 'expense.edit', 'expense.delete', 'expense.carryOver',
    'khata.conversion', 'khata.conversion.failed', 'khata.customer.clear', 'khata.customer.delete', 'khata.customer.payment', 'khata.customer.udhaar', 'khata.staff.advance', 'khata.staff.clearMonth',
    'khata.staff.delete', 'khata.staff.food', 'menu.add', 'menu.aliases', 'menu.availability', 'menu.delete', 'menu.reset', 'menu.stock', 'settings.change', 'settings.overhead', 'staff.add', 'staff.edit', 'staff.remove',
    'stock.adjust', 'stock.count', 'stock.link', 'stock.setup', 'stock.waste', 'refund.create', 'salary.paid', 'salary.undo', 'attendance.mark', 'purchase.edit', 'purchase.payment', 'purchase.catalog.edit',
    'recipe.edit', 'recipe.units.edit', 'supplier.add', 'supplier.edit', 'supplier.delete', 'supplier.deactivate', 'supplier.payment', 'supplier.payment.edit', 'supplier.payment.delete']) {
    assert.notEqual(actionLabel(code), code, `no label for ${code}`);
    assert.ok(actionGroup(code), `no group for ${code}`);
  }
  assert.equal(actionLabel('something.new'), 'something.new');
});

test('newest first; group and text filters (who, target, details)', () => {
  assert.deepEqual(filterAudit(log, 'ALL', '').map((x) => x.seq), [9, 8, 7, 6, 5, 4, 3, 2, 1]);
  assert.deepEqual(filterAudit(log, 'SALES', '').map((x) => x.seq), [3, 2]);
  assert.deepEqual(filterAudit(log, 'ALL', 'mzb-20251229-0001').map((x) => x.seq), [3, 2]);
  assert.deepEqual(filterAudit(log, 'ALL', 'cashier 1').map((x) => x.seq), [9, 5]);
  assert.deepEqual(filterAudit(log, 'ALL', 'cold fries').map((x) => x.seq), [3]);
  assert.deepEqual(filterAudit(log, 'ALL', 'wastage').map((x) => x.seq), [8], 'label text is searchable');
  assert.equal(filterAudit([...log, null as never, { seq: 99 } as never], 'ALL', '').length, 9, 'broken entries skipped');
});

test('missing entry numbers are reported', () => {
  assert.deepEqual(missingSeqs(log), { count: 0, first: null });
  assert.deepEqual(missingSeqs([e(1, 'a'), e(2, 'a'), e(5, 'a'), e(6, 'a'), e(9, 'a')]), { count: 4, first: 3 });
  assert.deepEqual(missingSeqs([e(3, 'a')]), { count: 2, first: 1 });
  assert.deepEqual(missingSeqs([e(1, 'a'), e(1, 'a'), e(2, 'a')]), { count: 0, first: null }, 'duplicates are not gaps');
  assert.deepEqual(missingSeqs([]), { count: 0, first: null });
});

test('details read as short lines; from → to changes are shown as such', () => {
  assert.deepEqual(detailLines({ monthlySalary: { from: 0, to: 12400 }, reason: 'x', none: null, obj: { a: 1 } }), [
    'monthlySalary: 0 → 12400', 'reason: x', 'none: —', 'obj: {"a":1}'
  ]);
  assert.deepEqual(detailLines(undefined), []);
});

test('deletes, failures and sign-in problems are flagged', () => {
  for (const a of ['expense.delete', 'khata.customer.clear', 'data.restore.failed', 'auth.locked', 'auth.denied', 'staff.remove', 'day.reopen', 'bill.afterClose', 'data.restore']) assert.ok(isAlert(a), a);
  for (const a of ['bill.create', 'refund.create', 'staff.add', 'auth.approval']) assert.ok(!isAlert(a), a);
});

test('the viewer never writes: auditView has no storage calls and audit.ts still has no edit/delete', async () => {
  const { readFileSync } = await import('node:fs');
  const view = readFileSync(new URL('../src/audit/auditView.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(view, /writeJson|setItem|kv\./);
  const sheet = readFileSync(new URL('../src/components/AuditLogSheet.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(sheet, /appendAudit|writeJson|setItem/);
  const audit = readFileSync(new URL('../src/audit/audit.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(audit, /export function (delete|remove|edit|update|clear)/i);
});
