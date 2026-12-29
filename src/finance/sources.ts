// Read-only loaders for the data the profit calculation needs.
// Kept separate from profit.ts so the calculation itself stays pure.
import type { MenuNameRef, SalaryPaymentRecord } from './profit';

const SALARY_PAYMENTS_KEY = 'mezbaan_staff_salary_payments';
const OVERHEAD_BY_MONTH_KEY = 'mezbaan_profit_overhead_by_month_v1';

/**
 * Menu lists for recipe name matching, in priority order.
 * 1. The live menu (`mezban_menu_items`).
 * 2. Older copies some devices still have (`mezbaan_menu_items`,
 *    `mezbaan_menu_items_v1`), so bills for renamed items keep their recipe.
 */
export function loadMenuNameSources(): MenuNameRef[][] {
  const sources: MenuNameRef[][] = [];
  for (const key of ['mezban_menu_items', 'mezbaan_menu_items', 'mezbaan_menu_items_v1']) {
    try {
      const parsed = JSON.parse(localStorage.getItem(key) || '[]');
      if (Array.isArray(parsed)) sources.push(parsed);
    } catch {
      // ignore unreadable copies
    }
  }
  return sources;
}

export function loadSalaryPayments(): SalaryPaymentRecord[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(SALARY_PAYMENTS_KEY) || '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function loadOverheadByMonth(): Record<string, string> {
  try {
    const raw = localStorage.getItem(OVERHEAD_BY_MONTH_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    }
    // Same legacy fallback the Sales screen uses.
    const legacy = localStorage.getItem('mezbaan_profit_overhead_v1');
    const now = new Date();
    const curKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    return legacy && parseFloat(legacy) > 0 ? { [curKey]: legacy } : {};
  } catch {
    return {};
  }
}
