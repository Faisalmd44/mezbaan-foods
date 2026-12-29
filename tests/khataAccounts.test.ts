// Phase 6d: customer khata accounts (moved out of SalesScreen).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { entryError, groupAccounts, khataTotals, visibleAccounts, whatsAppMessage, whatsAppUrl } from '../src/khata/khataAccounts';
import { buildDashboardSummary } from '../src/dashboard/summary';
import type { CustomerKhataTx } from '../src/utils/customerKhata';

let id = 0;
const tx = (customerName: string, type: 'UDHAAR' | 'PAYMENT', amount: number, dateStr: string, extra: Partial<CustomerKhataTx> = {}): CustomerKhataTx => ({
  id: ++id, customerName, type, amount, description: `${type} ${amount}`, dateStr, timestamp: id, phone: '', ...extra
});

const txs = [
  tx('Rahul', 'UDHAAR', 300.1, '2025-12-20'),
  tx(' rahul ', 'PAYMENT', 100, '2025-12-22', { phone: '98765 43210' }),
  tx('Rahul', 'UDHAAR', 50.2, '2025-12-22'),
  tx('Asha', 'UDHAAR', 80, '2025-12-01'),
  tx('Asha', 'PAYMENT', 80, '2025-12-02'),
  tx('Vik', 'UDHAAR', 20, '2025-12-10'),
  tx('Vik', 'PAYMENT', 50, '2025-12-11', { refundNumber: 'RF-1' }),
  tx('Zed', 'UDHAAR', 250.3, '2025-12-25')
];

test('groups by name ignoring case/spaces; balance = udhaar − payments, in exact paise', () => {
  const a = groupAccounts(txs);
  const rahul = a.find((x) => x.key === 'rahul')!;
  assert.equal(rahul.displayName, 'Rahul');
  const later = groupAccounts([tx('rahul', 'UDHAAR', 1, '2025-12-28'), ...txs]).find((x) => x.key === 'rahul')!;
  assert.equal(later.displayName, 'Rahul', 'the oldest spelling wins, not the newest');
  assert.equal(rahul.phone, '98765 43210', 'first phone found is kept');
  assert.equal(rahul.totalUdhaar, 350.3);
  assert.equal(rahul.totalPaid, 100);
  assert.equal(rahul.balance, 250.3);
  assert.equal(a.find((x) => x.key === 'vik')!.balance, -30, 'refund credit counts like a payment (advance)');
});

test('history is newest first by date, then by entry order; lastDate is the newest date', () => {
  const rahul = groupAccounts(txs).find((x) => x.key === 'rahul')!;
  assert.deepEqual(rahul.txs.map((t) => t.amount), [50.2, 100, 300.1]);
  assert.equal(rahul.lastDate, '2025-12-22');
});

test('total due adds positive balances only, and matches the Home dashboard', () => {
  const a = groupAccounts(txs);
  const t = khataTotals(a);
  assert.equal(t.due, 500.6);
  assert.equal(t.customersDue, 2);
  assert.equal(t.settled, 2);
  const home = buildDashboardSummary({ bills: [], refunds: [], customerKhata: txs, closedDays: new Set(), now: Date.now() });
  assert.equal(home.khataDue, t.due);
  assert.equal(home.khataCustomersDue, t.customersDue);
});

test('list: biggest balance first, search by name or phone, filter owe / settled', () => {
  const a = groupAccounts(txs);
  assert.deepEqual(visibleAccounts(a, '', 'ALL').map((x) => x.displayName), ['Rahul', 'Zed', 'Asha', 'Vik']);
  assert.deepEqual(visibleAccounts(a, '', 'DUE').map((x) => x.displayName), ['Rahul', 'Zed']);
  assert.deepEqual(visibleAccounts(a, '', 'SETTLED').map((x) => x.displayName), ['Asha', 'Vik']);
  assert.deepEqual(visibleAccounts(a, 'ASH', 'ALL').map((x) => x.displayName), ['Asha']);
  assert.deepEqual(visibleAccounts(a, '98765', 'ALL').map((x) => x.displayName), ['Rahul']);
});

test('broken entries are skipped', () => {
  const a = groupAccounts([...txs, null as never, { ...txs[0], customerName: '   ' }, { ...txs[0], customerName: 7 as never }]);
  assert.equal(a.length, 4);
});

test('WhatsApp message keeps the old wording; 10-digit phones get +91', () => {
  const rahul = groupAccounts(txs).find((x) => x.key === 'rahul')!;
  const msg = whatsAppMessage(rahul);
  assert.match(msg, /^\*MEZBAAN — Account Balance\*\nCustomer: \*Rahul\*\nTotal Amount: ₹350\.30\nTotal Paid: ₹100\.00\n\*Balance Due: ₹250\.30\*/);
  assert.match(msg, /• 2025-12-22 - Balance: ₹50\.20 \(UDHAAR 50\.2\)\n• 2025-12-22 - Paid: ₹100\.00/);
  assert.match(msg, /Thank you! — Mezbaan$/);
  assert.ok(whatsAppUrl('98765 43210', 'hi').startsWith('https://wa.me/919876543210?text=hi'));
  assert.ok(whatsAppUrl('+91 98765 43210', 'hi').startsWith('https://wa.me/919876543210?'));
  assert.equal(whatsAppUrl('', 'a b'), 'https://wa.me/?text=a%20b');
  assert.equal(whatsAppUrl('12345', 'x'), 'https://wa.me/?text=x', 'short numbers open the share picker');
});

test('entry check gives a reason instead of silently doing nothing', () => {
  const ok = { name: 'Rahul', amountText: '250', dateStr: '2025-12-29', today: '2025-12-29' };
  assert.equal(entryError(ok), null);
  assert.match(entryError({ ...ok, name: '  ' })!, /name/);
  assert.match(entryError({ ...ok, amountText: '' })!, /amount/);
  assert.match(entryError({ ...ok, amountText: '-5' })!, /amount/);
  assert.match(entryError({ ...ok, amountText: '0' })!, /amount/);
  assert.match(entryError({ ...ok, dateStr: '' })!, /date/);
  assert.match(entryError({ ...ok, dateStr: '2025-12-30' })!, /future/);
});
