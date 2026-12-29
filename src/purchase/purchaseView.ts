/**
 * Purchase screen data (Phase 6e). Moved out of SalesScreen so it is tested.
 * Rules are the same as before, with one fix: "Day sales" read the bill
 * fields from the wrong place and always showed ₹0.
 */
import type { BillWithItems } from '../types';
import type { DailyPurchaseEntry, DailyPurchaseLedger, PurchaseCatalogItem, PurchasePaidBy } from '../utils/dailyPurchase';
import { fromPaise, toPaise } from '../finance/money';
import { toDateKey } from '../finance/profit';

type DayMap = Record<string, DailyPurchaseEntry>;

/** Rate used for a row: the day's own rate, else the item's usual rate. */
export function rowRate(item: PurchaseCatalogItem, entry: DailyPurchaseEntry | undefined): number {
  return entry?.rate !== undefined ? entry.rate : item.defaultRate;
}

/** Row total in rupees, rounded to the paisa. */
export function rowTotal(item: PurchaseCatalogItem, entry: DailyPurchaseEntry | undefined): number {
  const qty = entry?.qty || 0;
  return qty > 0 ? fromPaise(Math.round(qty * toPaise(rowRate(item, entry)))) : 0;
}

export function dayTotals(catalog: PurchaseCatalogItem[], day: DayMap): { total: number; count: number } {
  let p = 0;
  let count = 0;
  for (const item of catalog) {
    const t = rowTotal(item, day[item.id]);
    if (t > 0 || (day[item.id]?.qty || 0) > 0) count += 1;
    p += toPaise(t);
  }
  return { total: fromPaise(p), count };
}

/** Month (YYYY-MM) and all-time totals. Entries for items no longer in the catalog still count. */
export function periodTotals(ledger: DailyPurchaseLedger, catalog: PurchaseCatalogItem[], monthPrefix: string): { month: number; allTime: number } {
  const byId = new Map(catalog.map((c) => [c.id, c]));
  let monthP = 0;
  let allP = 0;
  for (const [dateKey, entries] of Object.entries(ledger)) {
    if (!entries || typeof entries !== 'object') continue;
    for (const [itemId, entry] of Object.entries(entries)) {
      if (!entry || !entry.qty) continue;
      const rate = entry.rate !== undefined ? entry.rate : byId.get(itemId)?.defaultRate || 0;
      const p = Math.round(entry.qty * toPaise(rate));
      allP += p;
      if (dateKey.startsWith(monthPrefix)) monthP += p;
    }
  }
  return { month: fromPaise(monthP), allTime: fromPaise(allP) };
}

/** Bill totals on a date (for "Day sales" next to the day's purchases). */
export function daySales(bills: BillWithItems[], dateKey: string): number {
  let p = 0;
  for (const b of bills) {
    if (!b?.bill) continue;
    if (toDateKey(Number(b.bill.timestamp) || 0) === dateKey) p += toPaise(b.bill.totalAmount);
  }
  return fromPaise(p);
}

export function visiblePurchaseItems(catalog: PurchaseCatalogItem[], day: DayMap, search: string, onlyPurchased: boolean): PurchaseCatalogItem[] {
  const q = search.trim().toLowerCase();
  return catalog.filter((item) => (!q || item.name.toLowerCase().includes(q)) && (!onlyPurchased || (day[item.id]?.qty || 0) > 0));
}

/**
 * Typing a quantity or rate (same rules as before):
 * - quantity 0 with no rate typed removes the row,
 * - the payment method and supplier of the row are kept,
 * - a typed rate also becomes the item's usual rate.
 */
export function applyEntryChange(
  ledger: DailyPurchaseLedger,
  catalog: PurchaseCatalogItem[],
  dateKey: string,
  item: PurchaseCatalogItem,
  nextQty: number,
  nextRate?: number,
): { ledger: DailyPurchaseLedger; catalog: PurchaseCatalogItem[] | null } {
  const day = ledger[dateKey] || {};
  const qty = Math.max(0, Number.isFinite(nextQty) ? nextQty : 0);
  const rate =
    nextRate !== undefined ? (Number.isFinite(nextRate) ? Math.max(0, nextRate) : 0) : day[item.id]?.rate !== undefined ? day[item.id].rate : item.defaultRate;
  const nextDay = { ...day };
  if (qty === 0 && nextRate === undefined) delete nextDay[item.id];
  else nextDay[item.id] = { ...day[item.id], itemId: item.id, qty, rate };
  const nextCatalog = nextRate !== undefined && nextRate >= 0 ? catalog.map((c) => (c.id === item.id ? { ...c, defaultRate: nextRate } : c)) : null;
  return { ledger: { ...ledger, [dateKey]: nextDay }, catalog: nextCatalog };
}

/** Paid-by chip cycle: Cash → UPI → Credit (asks for a supplier) → Cash. */
export function nextPaidBy(current: PurchasePaidBy | undefined): PurchasePaidBy {
  const c = current ?? 'CASH';
  return c === 'CASH' ? 'UPI' : c === 'UPI' ? 'CREDIT' : 'CASH';
}

/** Parses a typed number; empty or junk is 0 (as before). */
export function parseTyped(text: string): number {
  if (text === '') return 0;
  const n = parseFloat(text);
  return Number.isNaN(n) ? 0 : n;
}

export function monthLabel(monthPrefix: string): string {
  const [y, m] = monthPrefix.split('-');
  const names = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${names[Math.max(0, (parseInt(m, 10) || 1) - 1)]} ${y}`;
}
