// Frozen copy of the profit formula from SalesScreen.tsx on `main` before
// Phase 1 (commit 45679e2 + PR #1). Only used by tests, to document exactly
// how the new numbers differ from what the app showed before.
import type { BillWithItems } from '../../src/types';
import { loadItemRecipes, calculateRecipeCost } from '../../src/utils/recipeCosting';
import { loadStaffKhata } from '../../src/utils/staffKhata';

export function legacyProfit(
  displayedBills: BillWithItems[],
  dateFilter: 'today' | 'week' | 'month' | 'all',
  selectedDayKey: string | null,
  overheadByMonth: Record<string, string>,
  now: Date
) {
  const total = displayedBills.reduce((acc, item) => acc + item.bill.totalAmount, 0);
  const recipes = loadItemRecipes();
  const recipeByName: Record<string, any> = {};
  for (const storageKey of ['mezbaan_menu_items', 'mezbaan_menu_items_v1']) {
    try {
      const parsedMenu = JSON.parse(localStorage.getItem(storageKey) || '[]');
      if (Array.isArray(parsedMenu)) {
        for (const m of parsedMenu) {
          const rec = recipes[Number(m.id)];
          if (rec && m.name) recipeByName[String(m.name).trim().toLowerCase()] = rec;
        }
      }
    } catch {}
  }
  let recipeMakingCost = 0;
  for (const entry of displayedBills) {
    for (const line of entry.items as any[]) {
      const menuId = Number(line.menuItemId ?? line.id ?? 0);
      const itemName = String(line.itemName || line.name || `Item #${menuId}`);
      const qty = Number(line.quantity ?? line.qty ?? 0);
      const recipe = recipes[menuId] || recipeByName[itemName.trim().toLowerCase()];
      recipeMakingCost += calculateRecipeCost(recipe) * qty;
    }
  }
  const khataState: any = loadStaffKhata();
  const validDates = new Set<string>();
  for (const entry of displayedBills) {
    const ts = Number((entry.bill as any)?.createdAt || 0);
    if (ts > 0) {
      const d = new Date(ts);
      validDates.add(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`);
    }
  }
  const todayKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const monthPrefix = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  if (selectedDayKey) validDates.add(selectedDayKey);
  else if (dateFilter === 'today') validDates.add(todayKey);
  const matchDate = (dateStr?: string) => {
    if (!dateStr) return false;
    if (dateFilter === 'all' && !selectedDayKey) return true;
    if (dateFilter === 'month' && !selectedDayKey) return dateStr.startsWith(monthPrefix);
    return validDates.has(dateStr);
  };
  const staffKhataCost = (Array.isArray(khataState.entries) ? khataState.entries : [])
    .filter((e: any) => matchDate(e.date))
    .reduce((s: number, e: any) => s + (Number(e.amount) || 0), 0);
  const staffSalaryCost = (Array.isArray(khataState.salaryPayments) ? khataState.salaryPayments : [])
    .filter((p: any) => matchDate(p.paidDate))
    .reduce((s: number, p: any) => s + (Number(p.amount) || 0), 0);
  const overhead = selectedDayKey
    ? 0
    : dateFilter === 'month'
    ? Math.max(0, parseFloat(overheadByMonth[monthPrefix] || '0') || 0)
    : dateFilter === 'all'
    ? Object.values(overheadByMonth).reduce((s, v) => s + Math.max(0, parseFloat(v || '0') || 0), 0)
    : 0;
  const netProfit = total - (recipeMakingCost + staffKhataCost + staffSalaryCost + overhead);
  return {
    revenue: total,
    recipeMakingCost: Math.round(recipeMakingCost * 100) / 100,
    staffExpense: Math.round((staffKhataCost + staffSalaryCost) * 100) / 100,
    overhead,
    netProfit: Math.round(netProfit * 100) / 100,
    partnerShare5: netProfit > 0 ? Math.round(netProfit * 0.05 * 100) / 100 : 0
  };
}
