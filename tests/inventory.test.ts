// Phase 5: raw-material stock.
import { storage, resetEnv } from './support/browserEnv';
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { setStorageAdapter, browserStorageAdapter } from '../src/data/persistence';
import { KEYS } from '../src/data/keys';
import {
  setItemStockSetup, linkRawUnit, stockLevels, recordCount, recordWastage, recordAdjustment, useByBills, loadStockMoves, itemHistory
} from '../src/inventory/inventory';
import { loadPurchaseCatalog, savePurchaseLedger, loadPurchaseLedger } from '../src/utils/dailyPurchase';
import { loadRecipeRawUnits, saveItemRecipes } from '../src/utils/recipeCosting';
import { saveMenuItems, getBills, exportAppDataJSON, restoreAppDataJSON } from '../src/data/storage';
import { createRefund } from '../src/refunds/refunds';
import { computeProfit, makePeriod, toDateKey } from '../src/finance/profit';
import { loadAuditLog } from '../src/audit/audit';
import { can, PIN_REQUIRED } from '../src/auth/permissions';
import { mapDoc, rebuildDoc } from '../src/data/sqlite/mapping';
import { SPEC_BY_KEY } from '../src/data/sqlite/schema';

beforeEach(() => {
  resetEnv();
  setStorageAdapter(browserStorageAdapter);
});

const DAY = 86_400_000;
const BUN = 'p_burger_bun_6';
const CHICKEN = 'p_chicken_boneless';

/** Buns (pc, pack of 6) and chicken (kg) set up; Zinger uses 1 bun + 1.5 × 100 g chicken; Veg uses an unlinked patty. */
function setup() {
  loadPurchaseCatalog();
  loadRecipeRawUnits();
  saveMenuItems([
    { id: 1, categoryId: 1, name: 'Chicken Zinger Burger', price: 120, isVeg: false, isAvailable: true, sortOrder: 0 },
    { id: 2, categoryId: 1, name: 'Veg Burger', price: 80, isVeg: true, isAvailable: true, sortOrder: 1 }
  ]);
  assert.equal(setItemStockSetup(BUN, { baseUnit: 'pc', packSize: 6, reorderLevel: 10 }), null);
  assert.equal(setItemStockSetup(CHICKEN, { baseUnit: 'kg', packSize: 1, reorderLevel: 2 }), null);
  assert.equal(linkRawUnit('ru_burger_bun', BUN, 1), null);
  assert.equal(linkRawUnit('ru_chicken_boneless_100g', CHICKEN, 0.1), null);
  saveItemRecipes({
    1: { menuItemId: 1, packagingCost: 4, updatedAt: 0, ingredients: [
      { id: 'a', purchaseItemId: 'ru_burger_bun', name: 'Burger Bun', unitHint: '1 pc', rate: 10, qtyUsed: 1 },
      { id: 'b', purchaseItemId: 'ru_chicken_boneless_100g', name: 'Chicken Boneless (100gm)', unitHint: '100 gm', rate: 28, qtyUsed: 1.5 }
    ] },
    2: { menuItemId: 2, packagingCost: 4, updatedAt: 0, ingredients: [
      { id: 'c', purchaseItemId: 'ru_burger_bun', name: 'Burger Bun', unitHint: '1 pc', rate: 10, qtyUsed: 1 },
      { id: 'd', purchaseItemId: 'ru_veg_patty', name: 'Veg Patty', unitHint: '1 pc', rate: 15, qtyUsed: 1 }
    ] }
  });
}

function addBill(no: string, ts: number, lines: [number, string, number][], mode = 'CASH') {
  const items = lines.map(([id, name, qty], i) => ({ id: ts + i + 1, billId: ts, itemId: id, itemName: name, quantity: qty, unitPrice: 100, lineTotal: 100 * qty }));
  const total = items.reduce((s, l) => s + l.lineTotal, 0);
  const all = getBills();
  all.unshift({ bill: { id: ts, billNumber: no, timestamp: ts, subtotal: total, taxRate: 0, taxAmount: 0, discountAmount: 0, totalAmount: total,
    paymentMode: mode as any, cashReceived: null, changeGiven: null, staffName: 'Admin', itemCount: 1 }, items });
  storage.setItem(KEYS.BILLS, JSON.stringify(all));
}

const line = (id: string, now: number) => stockLevels(now).lines.find((l) => l.item.id === id)!;

test('not counted yet → no stock number; opening count starts tracking', () => {
  setup();
  const t0 = Date.now();
  assert.equal(line(BUN, t0).stock, null);
  assert.equal(recordCount(BUN, 12).ok, true);
  const c = loadStockMoves()[0];
  assert.deepEqual([c.type, c.qty, c.reason, c.expected, c.difference], ['count', 12, 'Opening count', null, null]);
});

test('stock = count + later purchases × pack − sales use − wastage ± adjustments; counts record the difference', () => {
  setup();
  recordCount(BUN, 12);
  recordCount(CHICKEN, 5);
  const t = loadStockMoves()[0].ts;
  const today = toDateKey(t);
  const tomorrow = toDateKey(t + DAY);
  savePurchaseLedger({
    [today]: { [BUN]: { itemId: BUN, qty: 1, rate: 60 } },            // same day as the count: already on the shelf
    [tomorrow]: { [BUN]: { itemId: BUN, qty: 2, rate: 60 } }          // +12 buns
  });
  addBill('B-old', t - 1000, [[1, 'Chicken Zinger Burger', 5]]);      // before the count: ignored
  addBill('B1', t + 3600_000, [[1, 'Chicken Zinger Burger', 2], [2, 'Veg Burger', 1]]);
  addBill('K1', t + 7200_000, [[1, 'Chicken Zinger Burger', 1]], 'CUSTOMER_KHATA'); // khata sales use stock too
  const now = t + 2 * DAY;
  const bun = line(BUN, now);
  assert.deepEqual([bun.purchased, bun.used, bun.stock], [12, 4, 20]);
  const ch = line(CHICKEN, now);
  assert.deepEqual([ch.used, ch.stock], [0.45, 4.55]);

  // Editing the purchase row adjusts stock (it is read from the ledger).
  const ledger = loadPurchaseLedger();
  ledger[tomorrow][BUN].qty = 3;
  savePurchaseLedger(ledger);
  assert.equal(line(BUN, now).stock, 26);
});

test('wastage, adjustment and a stock count with a difference', () => {
  setup();
  recordCount(BUN, 30);
  assert.deepEqual(recordWastage(BUN, 2, ' '), { ok: false, error: 'Write a reason for the wastage' });
  assert.equal(recordWastage(BUN, 2, 'stale').ok, true);
  assert.equal(recordAdjustment(BUN, -1, 'dropped').ok, true);
  const now = Date.now() + 1000;
  assert.equal(line(BUN, now).stock, 27);
  const r = recordCount(BUN, 25, 'Weekly count');
  assert.equal(r.ok, true);
  assert.deepEqual([(r as any).move.expected, (r as any).move.difference], [27, -2]);
  assert.equal(line(BUN, Date.now() + 1000).stock, 25);
  const acts = loadAuditLog().map((e) => e.action);
  for (const a of ['stock.setup', 'stock.link', 'stock.count', 'stock.waste', 'stock.adjust']) assert.ok(acts.includes(a), a);
  assert.ok(itemHistory(BUN).some((h) => h.label.startsWith('Weekly count (difference -2)')));
});

test('refunds do not put stock back', () => {
  setup();
  recordCount(BUN, 10);
  const t = loadStockMoves()[0].ts;
  addBill('MZB-X', t + 1000, [[1, 'Chicken Zinger Burger', 3]]);
  const before = line(BUN, t + 5000).stock;
  assert.equal(createRefund({ billNumber: 'MZB-X', amount: 100, reason: 'cold' }).ok, true);
  assert.equal(line(BUN, t + 5000).stock, before);
  assert.equal(before, 7);
});

test('ingredients not linked to stock are listed; untracked items cannot be counted', () => {
  setup();
  addBill('B1', Date.now() - 1000, [[2, 'Veg Burger', 2]]);
  const { unlinked } = stockLevels();
  assert.deepEqual(unlinked.map((u) => [u.name, u.uses]), [['Veg Patty', 2]]);
  assert.deepEqual(recordCount('p_onion', 5), { ok: false, error: 'Set the unit and pack size for this item first' });
  assert.equal(useByBills(getBills()).byItem.get(BUN), 2);
});

test('low stock: at or below reorder level; suggested order covers 7 days of use', () => {
  setup();
  recordCount(BUN, 16);
  const t = loadStockMoves()[0].ts;
  addBill('B1', t + 1000, [[1, 'Chicken Zinger Burger', 8]]); // 8 buns used → 8 left (reorder 10)
  const l = line(BUN, t + 5000);
  assert.deepEqual([l.stock, l.low, l.use7], [8, true, 8]);
  assert.equal(l.suggestedPacks, Math.ceil((8 + 10 - 8) / 6)); // 2 packs
  assert.equal(stockLevels(t + 5000).lowCount, 1);
});

test('stock value uses the latest purchase rate (report only); profit unchanged', () => {
  setup();
  const d = toDateKey(Date.now() - 2 * DAY);
  savePurchaseLedger({ [d]: { [BUN]: { itemId: BUN, qty: 1, rate: 66 } } });
  recordCount(BUN, 12);
  assert.equal(line(BUN, Date.now() + 1000).value, 132); // 12 / 6 × 66
  const period = makePeriod({ filter: 'all' });
  const p = () => computeProfit({ bills: getBills(), period, recipes: {}, menuSources: [], staffKhata: [], salaryPayments: [], overheadByMonth: {}, purchaseLedger: loadPurchaseLedger() }).netProfit;
  const before = p();
  recordWastage(BUN, 3, 'spoiled');
  assert.equal(p(), before);
});

test('setup validation', () => {
  loadPurchaseCatalog();
  assert.equal(setItemStockSetup(BUN, { baseUnit: 'box' as any, packSize: 6 }), 'Choose a unit');
  assert.equal(setItemStockSetup(BUN, { baseUnit: 'pc', packSize: 0 }), 'Pack size must be more than 0');
  assert.equal(linkRawUnit('ru_burger_bun', BUN, 0), 'Quantity used must be more than 0');
  assert.equal(linkRawUnit('ru_burger_bun', null), null, 'unlink');
  assert.equal(loadRecipeRawUnits().find((u) => u.id === 'ru_burger_bun')!.stockItemId, undefined);
});

test('permissions: cashier records wastage; counts, adjustments and setup are Admin with PIN', () => {
  assert.equal(can({ role: 'CASHIER', isActive: true }, 'stock.waste'), true);
  assert.equal(can({ role: 'CASHIER', isActive: true }, 'stock.manage'), false);
  assert.equal(PIN_REQUIRED.has('stock.manage'), true);
});

test('stock moves and setup are in backups and SQLite', () => {
  setup();
  recordCount(BUN, 12);
  recordWastage(BUN, 1, 'x');
  const backup = exportAppDataJSON();
  assert.equal(JSON.parse(backup).stockMoves.length, 2);
  assert.equal(JSON.parse(backup).purchaseCatalog.find((c: any) => c.id === BUN).packSize, 6);
  storage.removeItem(KEYS.STOCK_MOVES);
  assert.equal(restoreAppDataJSON(backup).ok, true);
  assert.equal(loadStockMoves().length, 2);
  const spec = SPEC_BY_KEY.get(KEYS.STOCK_MOVES)!;
  const v = loadStockMoves();
  assert.equal(JSON.stringify(rebuildDoc(spec, mapDoc(spec, v)!.map((x) => ({ raw_json: x.raw })))), JSON.stringify(v));
});
