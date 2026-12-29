// Phase 5: raw-material stock (approved rules).
//
// Raw materials = purchase catalog items. Each can have a base unit
// (kg / g / pc / l / ml), a pack size (base units per purchase unit, e.g.
// "Burger bun 6pcs" = 6 pc) and a reorder level (base units).
//
// Stock is worked out from records that are never deleted:
//   stock = last count (opening or stock count)
//         + purchases dated after the count's day × pack size   (from the daily purchase ledger,
//                                                                so editing a row adjusts stock)
//         + adjustments − wastage                                (stock moves, after the count)
//         − use by sales                                         (bills after the count × recipe × link)
// A count is taken as the shelf stock at the END of its day for purchases
// (purchases dated the same day are already on the shelf) and at its exact
// time for sales, wastage and adjustments.
//
// Use by sales: every bill line (billing, AI, khata) → its recipe → each
// ingredient (a "Recipe Unit Rate") → the purchase item it is linked to.
// Refunds do not put stock back. Unlinked ingredients are listed.
// Drinks and other items sold as bought keep the menu's own stock count.
// Profit is unchanged (food cost from recipes); stock value is a report only.
import type { BillWithItems } from '../types';
import { readJson, writeJson } from '../data/persistence';
import { KEYS } from '../data/keys';
import { getBills } from '../data/storage';
import { appendAudit } from '../audit/audit';
import { getSessionActor } from '../auth/session';
import { fromPaise, toPaise } from '../finance/money';
import { buildRecipeNameIndex, toDateKey, type MenuNameRef } from '../finance/profit';
import { loadItemRecipes, loadRecipeRawUnits, saveRecipeRawUnits, type RecipeMap, type RecipeRawUnitItem } from '../utils/recipeCosting';
import { loadPurchaseCatalog, loadPurchaseLedger, savePurchaseCatalog, type DailyPurchaseLedger, type PurchaseCatalogItem } from '../utils/dailyPurchase';
import { loadMenuNameSources } from '../finance/sources';

export const BASE_UNITS = ['kg', 'g', 'pc', 'l', 'ml'] as const;
export type BaseUnit = (typeof BASE_UNITS)[number];

export type StockMoveType = 'count' | 'waste' | 'adjust';

export interface StockMove {
  id: string;
  itemId: string;
  type: StockMoveType;
  /** count: quantity on the shelf; waste: amount thrown (positive); adjust: + or − */
  qty: number;
  reason: string;
  dateKey: string;
  ts: number;
  byName: string;
  /** count only: what the app expected just before, and shelf − expected */
  expected?: number | null;
  difference?: number | null;
}

const round3 = (n: number) => Math.round(n * 1000) / 1000;

export function loadStockMoves(): StockMove[] {
  const l = readJson<unknown>(KEYS.STOCK_MOVES, []);
  return Array.isArray(l) ? (l as StockMove[]) : [];
}

// ---------- setup ----------

export function isTracked(item: PurchaseCatalogItem): boolean {
  return Boolean(item.baseUnit) && Number(item.packSize) > 0;
}

/** Admin only (checked by the screen). */
export function setItemStockSetup(itemId: string, setup: { baseUnit: BaseUnit; packSize: number; reorderLevel?: number }): string | null {
  if (!BASE_UNITS.includes(setup.baseUnit)) return 'Choose a unit';
  if (!(Number(setup.packSize) > 0)) return 'Pack size must be more than 0';
  const reorder = Number(setup.reorderLevel ?? 0);
  if (!Number.isFinite(reorder) || reorder < 0) return 'Reorder level must be 0 or more';
  const catalog = loadPurchaseCatalog();
  const item = catalog.find((c) => c.id === itemId);
  if (!item) return 'Item not found';
  savePurchaseCatalog(catalog.map((c) => (c.id === itemId ? { ...c, baseUnit: setup.baseUnit, packSize: round3(Number(setup.packSize)), reorderLevel: round3(reorder) } : c)));
  appendAudit('stock.setup', { target: item.name, details: { itemId, ...setup } });
  return null;
}

/** Links a recipe raw unit (ingredient) to a purchase item: 1 ingredient unit uses `stockQty` base units. Admin only. */
export function linkRawUnit(rawUnitId: string, stockItemId: string | null, stockQty?: number): string | null {
  const units = loadRecipeRawUnits();
  const ru = units.find((u) => u.id === rawUnitId);
  if (!ru) return 'Ingredient not found';
  if (stockItemId) {
    if (!loadPurchaseCatalog().some((c) => c.id === stockItemId)) return 'Purchase item not found';
    if (!(Number(stockQty) > 0)) return 'Quantity used must be more than 0';
  }
  saveRecipeRawUnits(units.map((u) => (u.id === rawUnitId
    ? (stockItemId ? { ...u, stockItemId, stockQty: round3(Number(stockQty)) } : (({ stockItemId: _a, stockQty: _b, ...rest }) => rest)(u))
    : u)));
  appendAudit('stock.link', { target: ru.name, details: { rawUnitId, stockItemId, stockQty } });
  return null;
}

// ---------- use by sales ----------

export interface UseResult {
  /** itemId → base units used */
  byItem: Map<string, number>;
  /** ingredients used by sales that are not linked to any purchase item */
  unlinked: Map<string, { name: string; uses: number }>;
}

/** Stock used by bills (each counted once; refunds do not put stock back). */
export function useByBills(
  bills: BillWithItems[],
  recipes: RecipeMap = loadItemRecipes(),
  rawUnits: RecipeRawUnitItem[] = loadRecipeRawUnits(),
  catalog: PurchaseCatalogItem[] = loadPurchaseCatalog(),
  menuSources: MenuNameRef[][] = loadMenuNameSources()
): UseResult {
  const byName = buildRecipeNameIndex(recipes, menuSources);
  const units = new Map(rawUnits.map((u) => [u.id, u]));
  const items = new Map(catalog.map((c) => [c.id, c]));
  const byItem = new Map<string, number>();
  const unlinked = new Map<string, { name: string; uses: number }>();
  for (const b of bills) {
    for (const line of b.items || []) {
      const l = line as unknown as Record<string, unknown>;
      const itemId = Number(l.itemId ?? 0) || 0;
      const qty = Number(l.quantity ?? 0) || 0;
      if (qty <= 0) continue;
      const recipe = (itemId > 0 ? recipes[itemId] : undefined) || byName[String(l.itemName || '').trim().toLowerCase()];
      if (!recipe) continue;
      for (const ing of recipe.ingredients || []) {
        const used = (Number(ing.qtyUsed) || 0) * qty;
        if (used <= 0) continue;
        const ru = units.get(ing.purchaseItemId);
        if (ru?.stockItemId && Number(ru.stockQty) > 0 && items.has(ru.stockItemId)) {
          byItem.set(ru.stockItemId, (byItem.get(ru.stockItemId) ?? 0) + used * Number(ru.stockQty));
        } else if (!ru && items.has(ing.purchaseItemId)) {
          // Older recipes pointing straight at a purchase item: quantity is in purchase units.
          const it = items.get(ing.purchaseItemId)!;
          byItem.set(it.id, (byItem.get(it.id) ?? 0) + used * (Number(it.packSize) || 1));
        } else {
          const key = ing.purchaseItemId || ing.name;
          const cur = unlinked.get(key) ?? { name: ru?.name ?? ing.name, uses: 0 };
          cur.uses += qty;
          unlinked.set(key, cur);
        }
      }
    }
  }
  for (const [k, v] of byItem) byItem.set(k, round3(v));
  return { byItem, unlinked };
}

// ---------- stock levels ----------

export interface StockLine {
  item: PurchaseCatalogItem;
  tracked: boolean;
  /** null until an opening count exists */
  stock: number | null;
  lastCount?: StockMove;
  purchased: number;
  used: number;
  wasted: number;
  adjusted: number;
  /** base units used in the last 7 days */
  use7: number;
  low: boolean;
  /** purchase units to order to cover the next 7 days and stay above the reorder level */
  suggestedPacks: number;
  /** stock value at the latest purchase rate (report only) */
  value: number | null;
}

function purchasedAfter(ledger: DailyPurchaseLedger, itemId: string, afterDate: string | null, upTo?: number): number {
  let q = 0;
  for (const [dateKey, day] of Object.entries(ledger || {})) {
    if (afterDate !== null && dateKey <= afterDate) continue;
    if (upTo !== undefined && dateKey > toDateKey(upTo)) continue;
    const e = day?.[itemId];
    if (e) q += Number(e.qty) || 0;
  }
  return q;
}

function latestRate(ledger: DailyPurchaseLedger, item: PurchaseCatalogItem): number {
  const dates = Object.keys(ledger || {}).filter((d) => ledger[d]?.[item.id]?.qty).sort();
  const last = dates.length ? ledger[dates[dates.length - 1]][item.id] : undefined;
  return Number(last?.rate ?? item.defaultRate) || 0;
}

export function stockLevels(now = Date.now()): { lines: StockLine[]; unlinked: { name: string; uses: number }[]; lowCount: number; totalValue: number } {
  const catalog = loadPurchaseCatalog();
  const ledger = loadPurchaseLedger();
  const moves = loadStockMoves();
  const bills = getBills();
  const recipes = loadItemRecipes();
  const rawUnits = loadRecipeRawUnits();
  const menuSources = loadMenuNameSources();
  const weekAgo = now - 7 * 86_400_000;
  // Work out each bill's use once, then add it up per item after that item's count.
  const perBill = bills
    .filter((b) => b.bill.timestamp <= now)
    .map((b) => ({ ts: b.bill.timestamp, use: useByBills([b], recipes, rawUnits, catalog, menuSources).byItem }))
    .filter((x) => x.use.size > 0);
  const use7 = new Map<string, number>();
  for (const x of perBill) if (x.ts > weekAgo) for (const [k, v] of x.use) use7.set(k, (use7.get(k) ?? 0) + v);

  const lines: StockLine[] = catalog.map((item) => {
    const tracked = isTracked(item);
    const pack = Number(item.packSize) || 1;
    // Moves are kept in the order they were saved (stable sort keeps that order for equal times).
    const mine = moves.filter((m) => m.itemId === item.id && m.ts <= now).sort((a, b) => a.ts - b.ts);
    let countIdx = -1;
    for (let i = mine.length - 1; i >= 0; i--) if (mine[i].type === 'count') { countIdx = i; break; }
    const lastCount = countIdx >= 0 ? mine[countIdx] : undefined;
    const after = mine.slice(countIdx + 1);
    const purchased = round3(purchasedAfter(ledger, item.id, lastCount ? lastCount.dateKey : null, now) * pack);
    const used = round3(perBill.reduce((s, x) => (!lastCount || x.ts > lastCount.ts ? s + (x.use.get(item.id) ?? 0) : s), 0));
    const wasted = round3(after.filter((m) => m.type === 'waste').reduce((s, m) => s + m.qty, 0));
    const adjusted = round3(after.filter((m) => m.type === 'adjust').reduce((s, m) => s + m.qty, 0));
    const stock = lastCount ? round3(lastCount.qty + purchased + adjusted - wasted - used) : null;
    const u7 = use7.get(item.id) ?? 0;
    const reorder = Number(item.reorderLevel) || 0;
    const low = tracked && stock !== null && reorder > 0 && stock <= reorder;
    const need = u7 + reorder - (stock ?? 0);
    const suggestedPacks = tracked && stock !== null && (low || need > 0) ? Math.max(0, Math.ceil(need / pack)) : 0;
    const value = stock !== null && tracked ? fromPaise(Math.round((Math.max(0, stock) / pack) * toPaise(latestRate(ledger, item)))) : null;
    return { item, tracked, stock, lastCount, purchased, used, wasted, adjusted, use7: round3(u7), low, suggestedPacks, value };
  });

  const { unlinked } = useByBills(bills.filter((b) => b.bill.timestamp > weekAgo), recipes, rawUnits, catalog, menuSources);
  return {
    lines,
    unlinked: [...unlinked.values()].sort((a, b) => b.uses - a.uses),
    lowCount: lines.filter((l) => l.low).length,
    totalValue: fromPaise(lines.reduce((s, l) => s + toPaise(l.value ?? 0), 0))
  };
}

export function stockOf(itemId: string, now = Date.now()): StockLine | undefined {
  return stockLevels(now).lines.find((l) => l.item.id === itemId);
}

// ---------- recording ----------

type Result = { ok: true; move: StockMove } | { ok: false; error: string };

function record(itemId: string, type: StockMoveType, qty: number, reason: string, extra: Partial<StockMove> = {}): Result {
  const item = loadPurchaseCatalog().find((c) => c.id === itemId);
  if (!item) return { ok: false, error: 'Item not found' };
  if (!isTracked(item)) return { ok: false, error: 'Set the unit and pack size for this item first' };
  const actor = getSessionActor();
  const ts = Date.now();
  const move: StockMove = { id: `stk_${ts}_${Math.floor(Math.random() * 1000)}`, itemId, type, qty: round3(qty), reason: reason.trim(), dateKey: toDateKey(ts), ts, byName: actor ? actor.name : 'Admin', ...extra };
  writeJson(KEYS.STOCK_MOVES, [...loadStockMoves(), move]);
  appendAudit(`stock.${type}`, { target: item.name, details: { itemId, qty: move.qty, unit: item.baseUnit, reason: move.reason, expected: move.expected, difference: move.difference } });
  return { ok: true, move };
}

/** Opening count or stock count: what is on the shelf now. Records the difference from expected. */
export function recordCount(itemId: string, shelfQty: number, note = ''): Result {
  if (!Number.isFinite(shelfQty) || shelfQty < 0) return { ok: false, error: 'Enter the quantity on the shelf (0 or more)' };
  const before = stockOf(itemId);
  const expected = before?.stock ?? null;
  return record(itemId, 'count', shelfQty, note || (expected === null ? 'Opening count' : 'Stock count'), {
    expected,
    difference: expected === null ? null : round3(shelfQty - expected)
  });
}

export function recordWastage(itemId: string, qty: number, reason: string): Result {
  if (!(qty > 0)) return { ok: false, error: 'Enter how much was wasted' };
  if (!reason.trim()) return { ok: false, error: 'Write a reason for the wastage' };
  return record(itemId, 'waste', qty, reason);
}

export function recordAdjustment(itemId: string, qty: number, reason: string): Result {
  if (!Number.isFinite(qty) || qty === 0) return { ok: false, error: 'Enter the change (+ or −)' };
  if (!reason.trim()) return { ok: false, error: 'Write a reason for the adjustment' };
  return record(itemId, 'adjust', qty, reason);
}

/** History for one item: counts, wastage, adjustments, purchases and daily use (newest first). */
export function itemHistory(itemId: string, days = 30): { dateKey: string; ts: number; label: string; qty: number | null; kind: string }[] {
  const item = loadPurchaseCatalog().find((c) => c.id === itemId);
  if (!item) return [];
  const pack = Number(item.packSize) || 1;
  const since = toDateKey(Date.now() - days * 86_400_000);
  const out: { dateKey: string; ts: number; label: string; qty: number | null; kind: string }[] = [];
  for (const m of loadStockMoves().filter((x) => x.itemId === itemId && x.dateKey >= since)) {
    const label = m.type === 'count'
      ? `${m.reason}${m.difference != null && m.difference !== 0 ? ` (difference ${m.difference > 0 ? '+' : ''}${m.difference})` : ''}`
      : `${m.type === 'waste' ? 'Wastage' : 'Adjustment'}: ${m.reason}`;
    out.push({ dateKey: m.dateKey, ts: m.ts, label: `${label} · ${m.byName}`, qty: m.type === 'waste' ? -m.qty : m.qty, kind: m.type });
  }
  for (const [dateKey, day] of Object.entries(loadPurchaseLedger())) {
    const e = day?.[itemId];
    if (dateKey >= since && e && Number(e.qty) > 0) out.push({ dateKey, ts: new Date(`${dateKey}T23:59:59`).getTime(), label: `Purchase ${e.qty} × ${item.unitHint}`, qty: round3(Number(e.qty) * pack), kind: 'purchase' });
  }
  const byDay = new Map<string, BillWithItems[]>();
  for (const b of getBills()) {
    const k = toDateKey(b.bill.timestamp);
    if (k >= since) byDay.set(k, [...(byDay.get(k) ?? []), b]);
  }
  for (const [dateKey, list] of byDay) {
    const used = useByBills(list).byItem.get(itemId);
    if (used) out.push({ dateKey, ts: new Date(`${dateKey}T23:59:58`).getTime(), label: `Used by sales (${list.length} bills)`, qty: -used, kind: 'use' });
  }
  return out.sort((a, b) => b.ts - a.ts);
}
