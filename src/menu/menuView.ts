/**
 * Menu screen stock rules (Phase 6h). Moved out of MenuManageScreen so they
 * are tested; same as before:
 * - a missing stock count is treated as 15,
 * - out of stock = switched off or 0 left,
 * - low stock = on, more than 0 and at or below the warning threshold.
 */
import type { MenuItem } from '../types';

export type MenuStockFilter = 'ALL' | 'LOW_STOCK' | 'OUT_OF_STOCK';
export type MenuStockStatus = 'OK' | 'LOW' | 'OUT';

export const DEFAULT_STOCK = 15;

export function stockOfItem(item: Pick<MenuItem, 'stockQuantity'>): number {
  return item.stockQuantity ?? DEFAULT_STOCK;
}

export function stockStatus(item: Pick<MenuItem, 'stockQuantity' | 'isAvailable'>, threshold: number): MenuStockStatus {
  const qty = stockOfItem(item);
  if (!item.isAvailable || qty === 0) return 'OUT';
  if (qty > 0 && qty <= threshold) return 'LOW';
  return 'OK';
}

export function filterMenu(items: MenuItem[], categoryId: number | null, filter: MenuStockFilter, threshold: number): MenuItem[] {
  return items.filter((item) => {
    if (categoryId !== null && item.categoryId !== categoryId) return false;
    const st = stockStatus(item, threshold);
    if (filter === 'LOW_STOCK') return st === 'LOW';
    if (filter === 'OUT_OF_STOCK') return st === 'OUT';
    return true;
  });
}

export function stockCounts(items: MenuItem[], threshold: number): { total: number; low: number; out: number } {
  let low = 0;
  let out = 0;
  for (const i of items) {
    const st = stockStatus(i, threshold);
    if (st === 'LOW') low += 1;
    else if (st === 'OUT') out += 1;
  }
  return { total: items.length, low, out };
}

/** Recipe cost margin in whole percent, 0 when there is no cost or price. */
export function marginPct(price: number, cost: number): number {
  return cost > 0 && price > 0 ? Math.round(((price - cost) / price) * 100) : 0;
}
