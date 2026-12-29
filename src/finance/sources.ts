// Read-only loaders for the data the profit calculation needs.
// Kept separate from profit.ts so the calculation itself stays pure.
import type { MenuNameRef } from './profit';
import { readJson } from '../data/persistence';
import { KEYS } from '../data/keys';

export { loadSalaryPayments } from '../data/payroll';
export { loadOverheadByMonth } from '../data/overhead';

/**
 * Menu lists for recipe name matching, in priority order.
 * 1. The live menu (`mezban_menu_items`).
 * 2. Older copies some devices still have (`mezbaan_menu_items`,
 *    `mezbaan_menu_items_v1`), so bills for renamed items keep their recipe.
 */
export function loadMenuNameSources(): MenuNameRef[][] {
  const sources: MenuNameRef[][] = [];
  for (const key of [KEYS.MENU_ITEMS, ...KEYS.MENU_ITEMS_OLD_COPIES]) {
    const parsed = readJson<unknown>(key, []);
    if (Array.isArray(parsed)) sources.push(parsed as MenuNameRef[]);
  }
  return sources;
}
