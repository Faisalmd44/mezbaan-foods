// Phase 7a: custom voice names (Admin, Menu) and the editable bill draft.
import { storage, resetEnv } from './support/browserEnv';
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { setStorageAdapter, browserStorageAdapter } from '../src/data/persistence';
import { KEYS } from '../src/data/keys';
import { loadCustomAliases, setCustomAliases, MAX_ALIASES_PER_ITEM } from '../src/voice/aliases';
import { parseVoiceBill } from '../src/voice/parseBill';
import { addItem, draftTotals, dropUnknown, fromVoiceDraft, markSure, needsCheck, setPayment, setQty, swapItem, toCartLines } from '../src/voice/draft';
import { exportAppDataJSON, restoreAppDataJSON } from '../src/data/storage';
import { INITIAL_MENU_ITEMS } from '../src/data/initialData';
import type { MenuItem } from '../src/types';

const MENU = INITIAL_MENU_ITEMS as MenuItem[];
const item = (n: string) => MENU.find((m) => m.name === n)!;

beforeEach(() => {
  resetEnv();
  setStorageAdapter(browserStorageAdapter);
});

test('custom voice names: saved, cleaned, de-duplicated and audited', () => {
  const zb = item('Chicken Zinger Burger');
  const r = setCustomAliases(zb, ['  ZB ', 'zb', 'Zingar', ''], MENU);
  assert.deepEqual(r, { ok: true, aliases: ['ZB', 'Zingar'] });
  assert.deepEqual(loadCustomAliases(), { [String(zb.id)]: ['ZB', 'Zingar'] });
  assert.deepEqual(storage.auditActions(), ['menu.aliases']);
  setCustomAliases(zb, [], MENU);
  assert.deepEqual(loadCustomAliases(), {}, 'empty list removes the entry');
});

test('a voice name can mean one dish only', () => {
  const zb = item('Chicken Zinger Burger');
  const coke = item('Coke Can');
  assert.equal(setCustomAliases(zb, ['coke'], MENU).ok, false, 'auto name of another dish');
  assert.match((setCustomAliases(zb, ['Coke Can'], MENU) as { error: string }).error, /already means Coke Can/);
  setCustomAliases(coke, ['thanda'], MENU);
  assert.match((setCustomAliases(zb, ['Thanda'], MENU) as { error: string }).error, /already means Coke Can/);
});

test('limits: length and count', () => {
  const zb = item('Chicken Zinger Burger');
  assert.equal(setCustomAliases(zb, ['x'.repeat(41)], MENU).ok, false);
  assert.equal(setCustomAliases(zb, Array.from({ length: MAX_ALIASES_PER_ITEM + 1 }, (_, i) => `name${String.fromCharCode(97 + i)}`), MENU).ok, false);
  assert.equal(setCustomAliases(zb, ['!!!'], MENU).ok, false);
  assert.deepEqual(loadCustomAliases(), {}, 'nothing saved on error');
});

test('voice names are in the backup and come back on restore (an empty map from the Sheet is fine)', () => {
  const zb = item('Chicken Zinger Burger');
  setCustomAliases(zb, ['ZB'], MENU);
  const backup = JSON.parse(exportAppDataJSON());
  assert.deepEqual(backup.menuAliases, { [String(zb.id)]: ['ZB'] });
  storage.removeItem(KEYS.MENU_ALIASES);
  assert.equal(restoreAppDataJSON(JSON.stringify({ bills: [], menuAliases: backup.menuAliases })).ok, true);
  assert.deepEqual(loadCustomAliases(), { [String(zb.id)]: ['ZB'] });
  assert.equal(restoreAppDataJSON(JSON.stringify({ bills: [], menuAliases: [] })).ok, true);
});

test('draft editing: quantity, remove at 0, swap, add a missed word, payment', () => {
  const v = parseVoiceBill(['Rahul ka 2 zinger burger aur ek lassi'], MENU)!;
  let d = fromVoiceDraft(v);
  assert.deepEqual(d.unknown, ['lassi']);
  d = addItem(d, item('Coke Can'), 1, 'lassi');
  assert.deepEqual(d.unknown, []);
  assert.deepEqual(d.lines.map((l) => [l.name, l.qty]), [['Chicken Zinger Burger', 2], ['Coke Can', 1]]);
  d = setQty(d, item('Coke Can').id, 3);
  d = swapItem(d, item('Chicken Zinger Burger').id, item('Chicken Patty Burger'));
  assert.deepEqual(d.lines.map((l) => [l.name, l.qty]), [['Chicken Patty Burger', 2], ['Coke Can', 3]]);
  d = swapItem(d, item('Chicken Patty Burger').id, item('Coke Can'));
  assert.deepEqual(d.lines.map((l) => [l.name, l.qty]), [['Coke Can', 5]], 'swapping onto a dish already there adds up');
  d = setQty(d, item('Coke Can').id, 0);
  assert.equal(d.lines.length, 0);
  d = setPayment(d, 'UPI');
  assert.equal(d.payment, 'UPI');
  assert.equal(d.paymentHeard, true);
  assert.equal(d.customerName, 'Rahul');
  assert.deepEqual(dropUnknown({ ...d, unknown: ['a', 'b', 'a'] }, 'a').unknown, ['b', 'a']);
});

test('"not sure" lines block Confirm & save until checked; part quantity is cleared by a whole number', () => {
  let d = fromVoiceDraft(parseVoiceBill(['dhai coke'], MENU)!);
  assert.equal(needsCheck(d), true);
  d = setQty(d, item('Coke Can').id, 3);
  assert.equal(needsCheck(d), false);
  const off = MENU.map((m) => (m.name === 'Wings' ? { ...m, isAvailable: false } : m));
  let w = fromVoiceDraft(parseVoiceBill(['2 wings'], off)!);
  assert.equal(needsCheck(w), true);
  w = markSure(w, item('Wings').id);
  assert.equal(needsCheck(w), false);
});

test('cart lines and totals use the same rules as Billing', () => {
  const d = fromVoiceDraft(parseVoiceBill(['2 zinger burger aur ek coke'], MENU)!);
  const lines = toCartLines(d);
  const zb = item('Chicken Zinger Burger');
  assert.deepEqual(lines[0], { itemId: zb.id, name: zb.name, unitPrice: zb.price, quantity: 2, isVeg: zb.isVeg, lineTotal: zb.price * 2 });
  const t = draftTotals(d, true, 5);
  const sub = zb.price * 2 + item('Coke Can').price;
  assert.equal(t.subtotal, sub);
  assert.equal(t.taxAmount, Math.round(sub * 5) / 100);
  assert.equal(draftTotals(d, false, 5).total, sub);
});
