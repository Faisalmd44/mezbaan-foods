// Phase 6h: menu screen stock rules (moved out of MenuManageScreen).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { filterMenu, marginPct, stockCounts, stockOfItem, stockStatus } from '../src/menu/menuView';
import type { MenuItem } from '../src/types';

const item = (id: number, categoryId: number, stockQuantity: number | undefined, isAvailable = true): MenuItem =>
  ({ id, categoryId, name: `Item ${id}`, price: 100, isVeg: true, isAvailable, sortOrder: id, stockQuantity }) as MenuItem;

const items = [item(1, 1, 20), item(2, 1, 5), item(3, 2, 1), item(4, 2, 0), item(5, 1, 30, false), item(6, 2, undefined)];

test('status: out = off or 0 left; low = on, above 0, at or below the threshold; missing count = 15', () => {
  assert.equal(stockOfItem(items[5]), 15);
  assert.deepEqual(items.map((i) => stockStatus(i, 5)), ['OK', 'LOW', 'LOW', 'OUT', 'OUT', 'OK']);
  assert.equal(stockStatus(items[5], 15), 'LOW', 'missing count counts as 15');
});

test('counts and filters (category + stock) match the tiles', () => {
  assert.deepEqual(stockCounts(items, 5), { total: 6, low: 2, out: 2 });
  assert.deepEqual(filterMenu(items, null, 'LOW_STOCK', 5).map((i) => i.id), [2, 3]);
  assert.deepEqual(filterMenu(items, null, 'OUT_OF_STOCK', 5).map((i) => i.id), [4, 5]);
  assert.deepEqual(filterMenu(items, 2, 'ALL', 5).map((i) => i.id), [3, 4, 6]);
  assert.deepEqual(filterMenu(items, 1, 'OUT_OF_STOCK', 5).map((i) => i.id), [5]);
});

test('recipe margin', () => {
  assert.equal(marginPct(100, 45), 55);
  assert.equal(marginPct(100, 0), 0, 'no recipe cost');
  assert.equal(marginPct(0, 20), 0);
  assert.equal(marginPct(80, 100), -25, 'selling below cost shows negative');
});
