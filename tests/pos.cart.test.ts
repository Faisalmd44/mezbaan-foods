// Phase 6b: billing cart rules, moved out of PosScreen unchanged.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addOne, removeOne, cartLinesOf, itemCount, parseCash, changeDue, canPlaceOrder, quickCashOptions, PAYMENT_MODES, PAYMENT_LABEL } from '../src/pos/cart';

const tea = { id: 1, name: 'Tea', price: 15, isVeg: true, isAvailable: true };
const biryani = { id: 2, name: 'Biryani', price: 180, isVeg: false, isAvailable: true };

test('adding and removing keeps line totals right; zero removes the line', () => {
  let cart = addOne({}, tea);
  cart = addOne(cart, tea);
  cart = addOne(cart, biryani);
  assert.deepEqual(cart[1], { itemId: 1, name: 'Tea', unitPrice: 15, quantity: 2, isVeg: true, lineTotal: 30 });
  assert.equal(itemCount(cartLinesOf(cart)), 3);
  cart = removeOne(cart, 1);
  assert.equal(cart[1].quantity, 1);
  assert.equal(cart[1].lineTotal, 15);
  cart = removeOne(cart, 1);
  assert.equal(cart[1], undefined);
  assert.equal(removeOne(cart, 99), cart, 'removing a missing item changes nothing');
});

test('unavailable dishes cannot be added', () => {
  const cart = addOne({}, { ...tea, isAvailable: false });
  assert.deepEqual(cart, {});
});

test('the price is fixed when first added (later menu price changes do not touch an open bill)', () => {
  let cart = addOne({}, tea);
  cart = addOne(cart, { ...tea, price: 20 });
  assert.equal(cart[1].unitPrice, 15);
  assert.equal(cart[1].lineTotal, 30);
});

test('lines are listed by name, as printed', () => {
  const cart = addOne(addOne({}, tea), biryani);
  assert.deepEqual(cartLinesOf(cart).map((l) => l.name), ['Biryani', 'Tea']);
});

test('cash rules: enough cash needed, change rounded to the paisa, other modes need only items', () => {
  assert.equal(parseCash(''), null);
  assert.equal(parseCash('abc'), null);
  assert.equal(parseCash('0'), null, 'zero counts as nothing typed (old behaviour)');
  assert.equal(parseCash('500'), 500);
  assert.equal(canPlaceOrder(0, 'UPI', null, 100), false);
  assert.equal(canPlaceOrder(1, 'UPI', null, 100), true);
  assert.equal(canPlaceOrder(1, 'CUSTOMER_KHATA', null, 100), true);
  assert.equal(canPlaceOrder(1, 'CASH', null, 100), false);
  assert.equal(canPlaceOrder(1, 'CASH', 99.99, 100), false);
  assert.equal(canPlaceOrder(1, 'CASH', 100, 100), true);
  assert.equal(changeDue('CASH', 500, 367.5), 132.5);
  assert.equal(changeDue('CASH', 0.3, 0.1), 0.2, 'no floating point noise');
  assert.equal(changeDue('CASH', 50, 100), 0, 'never negative');
  assert.equal(changeDue('UPI', 500, 100), null);
});

test('quick cash: exact, next ₹10, +50, +100', () => {
  assert.deepEqual(quickCashOptions(367.5), [367.5, 370, 420, 470]);
  assert.deepEqual(quickCashOptions(370), [370, 420, 470]);
  assert.deepEqual(quickCashOptions(0), []);
});

test('all five payment modes are offered, with labels', () => {
  assert.deepEqual(PAYMENT_MODES, ['CASH', 'UPI', 'OTHER', 'CUSTOMER_KHATA', 'STAFF_KHATA']);
  for (const m of PAYMENT_MODES) assert.ok(PAYMENT_LABEL[m]);
});
