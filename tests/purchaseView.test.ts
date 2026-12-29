// Phase 6e: purchase screen data (moved out of SalesScreen).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  applyEntryChange, dayTotals, daySales, monthLabel, nextPaidBy, parseTyped, periodTotals, rowRate, rowTotal, visiblePurchaseItems
} from '../src/purchase/purchaseView';
import type { DailyPurchaseLedger, PurchaseCatalogItem } from '../src/utils/dailyPurchase';
import type { BillWithItems } from '../src/types';

const onion: PurchaseCatalogItem = { id: 'onion', name: 'Onion', unitHint: 'per kg', defaultRate: 60 };
const buns: PurchaseCatalogItem = { id: 'buns', name: 'Burger bun 6pcs', unitHint: '6 pcs', defaultRate: 60.1 };
const mayo: PurchaseCatalogItem = { id: 'mayo', name: 'Veg mayo', unitHint: 'pack', defaultRate: 0 };
const catalog = [onion, buns, mayo];

const ledger: DailyPurchaseLedger = {
  '2025-12-29': {
    onion: { itemId: 'onion', qty: 2.5, rate: 58 },
    buns: { itemId: 'buns', qty: 3, rate: 60.1, paidBy: 'CREDIT', supplierId: 's1' }
  },
  '2025-12-01': { onion: { itemId: 'onion', qty: 1, rate: 60 } },
  '2025-11-30': { gone: { itemId: 'gone', qty: 2, rate: 10 } }, // item no longer in the catalog
  '2025-11-29': null as never
};

test('row rate falls back to the usual rate; totals are exact to the paisa', () => {
  assert.equal(rowRate(onion, undefined), 60);
  assert.equal(rowRate(onion, { itemId: 'onion', qty: 1, rate: 0 }), 0, 'a typed 0 rate is kept');
  assert.equal(rowTotal(buns, ledger['2025-12-29'].buns), 180.3);
  assert.equal(rowTotal(onion, ledger['2025-12-29'].onion), 145);
  assert.equal(rowTotal(onion, undefined), 0);
  assert.deepEqual(dayTotals(catalog, ledger['2025-12-29']), { total: 325.3, count: 2 });
  assert.deepEqual(dayTotals(catalog, {}), { total: 0, count: 0 });
});

test('month and all-time totals include items later removed from the catalog', () => {
  assert.deepEqual(periodTotals(ledger, catalog, '2025-12'), { month: 385.3, allTime: 405.3 });
  assert.deepEqual(periodTotals({}, catalog, '2025-12'), { month: 0, allTime: 0 });
});

test('day sales add up the bills of that date (this always showed ₹0 before)', () => {
  const bill = (ts: number, total: number) => ({ bill: { timestamp: ts, totalAmount: total }, items: [] }) as unknown as BillWithItems;
  const bills = [bill(new Date(2025, 11, 29, 9).getTime(), 100.1), bill(new Date(2025, 11, 29, 23).getTime(), 200.2), bill(new Date(2025, 11, 30, 1).getTime(), 999), null as never];
  assert.equal(daySales(bills, '2025-12-29'), 300.3);
  assert.equal(daySales(bills, '2025-12-28'), 0);
});

test('search and "bought only" filter', () => {
  const day = ledger['2025-12-29'];
  assert.deepEqual(visiblePurchaseItems(catalog, day, 'bun', false).map((i) => i.id), ['buns']);
  assert.deepEqual(visiblePurchaseItems(catalog, day, '', true).map((i) => i.id), ['onion', 'buns']);
  assert.deepEqual(visiblePurchaseItems(catalog, day, 'mayo', true), []);
});

test('typing a quantity keeps the paid-by and supplier; 0 removes the row; a rate updates the usual rate', () => {
  const d = '2025-12-29';
  const a = applyEntryChange(ledger, catalog, d, buns, 4);
  assert.deepEqual(a.ledger[d].buns, { itemId: 'buns', qty: 4, rate: 60.1, paidBy: 'CREDIT', supplierId: 's1' });
  assert.equal(a.catalog, null, 'quantity alone does not touch the catalog');
  assert.equal(ledger[d].buns.qty, 3, 'input ledger is not changed');

  const b = applyEntryChange(ledger, catalog, d, onion, 0);
  assert.equal(b.ledger[d].onion, undefined);

  const c = applyEntryChange(ledger, catalog, d, mayo, 0, 95);
  assert.deepEqual(c.ledger[d].mayo, { itemId: 'mayo', qty: 0, rate: 95 }, 'a rate typed before the quantity is kept');
  assert.equal(c.catalog!.find((x) => x.id === 'mayo')!.defaultRate, 95);

  const e = applyEntryChange(ledger, catalog, '2026-01-02', onion, 1);
  assert.deepEqual(e.ledger['2026-01-02'].onion, { itemId: 'onion', qty: 1, rate: 60 }, 'new day uses the usual rate');
  assert.equal(applyEntryChange(ledger, catalog, d, onion, -3).ledger[d].onion, undefined, 'negative becomes 0');
});

test('paid-by chip cycles Cash → UPI → Credit → Cash; typed numbers', () => {
  assert.equal(nextPaidBy(undefined), 'UPI');
  assert.equal(nextPaidBy('CASH'), 'UPI');
  assert.equal(nextPaidBy('UPI'), 'CREDIT');
  assert.equal(nextPaidBy('CREDIT'), 'CASH');
  assert.equal(parseTyped(''), 0);
  assert.equal(parseTyped('abc'), 0);
  assert.equal(parseTyped('2.5'), 2.5);
  assert.equal(monthLabel('2025-12'), 'Dec 2025');
});
