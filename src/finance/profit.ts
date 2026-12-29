// Single source of truth for sales and profit numbers.
// Used by the Sales screen profit card and the AI assistant.
//
// Rules:
// - Revenue for profit = bill total. GST collected is reported separately and is
//   subtracted only for a GST-registered business (it is owed to the government).
//   MEZBAAN is not registered, so the default keeps GST in revenue.
// - Food cost = recipe cost × quantity sold. Purchases are shown for reference
//   only and are never added on top (that would count the same food twice).
// - Staff cost = staff khata entries (food + advance) by entry date
//   + salary payments by paid date, within the period.
// - Fixed overhead applies to Month and All Time views only (unchanged).
import type { BillWithItems } from '../types';
import { calculateRecipeCost, type ItemRecipe, type RecipeMap } from '../utils/recipeCosting';
import type { StaffKhataEntry } from '../utils/staffKhata';
import type { DailyPurchaseLedger } from '../utils/dailyPurchase';

/** Minimal expense shape needed here (full type in src/expenses/expenses.ts). */
export interface ExpenseRef {
  kind: 'dated' | 'monthly';
  dateKey: string;
  month?: string;
  amount: number;
  category?: string;
}

/** Minimal refund shape needed here (full type in src/refunds/refunds.ts). */
export interface RefundRef {
  dateKey: string;
  amount: number;
  tax?: number;
}
import { fromPaise, percentOf, toPaise } from './money';

export const PARTNER_SHARE_PCT = 5;

export interface SalaryPaymentRecord {
  id?: string;
  staffId: number;
  month: string; // YYYY-MM the salary is for
  netPaid: number;
  paidDate: string; // YYYY-MM-DD
}

export interface MenuNameRef {
  id: number;
  name: string;
}

// ---------- Periods ----------

export type PeriodKind = 'day' | 'today' | 'week' | 'month' | 'all';

export interface Period {
  kind: PeriodKind;
  /** true if a YYYY-MM-DD date falls in this period */
  includes: (dateKey: string) => boolean;
  /** YYYY-MM for month periods */
  monthPrefix?: string;
}

export function toDateKey(dateOrTs: Date | number): string {
  const d = typeof dateOrTs === 'number' ? new Date(dateOrTs) : dateOrTs;
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function toMonthKey(dateOrTs: Date | number): string {
  return toDateKey(dateOrTs).slice(0, 7);
}

/** Monday-to-Sunday week containing `now`, as date keys (same rule as the Sales screen). */
export function weekDateKeys(now: Date): string[] {
  const dow = now.getDay();
  const monday = new Date(now);
  monday.setDate(now.getDate() + (dow === 0 ? -6 : 1 - dow));
  monday.setHours(0, 0, 0, 0);
  const keys: string[] = [];
  for (let i = 0; i < 7; i++) {
    const d = new Date(monday);
    d.setDate(monday.getDate() + i);
    keys.push(toDateKey(d));
  }
  return keys;
}

export function makePeriod(opts: {
  filter: 'today' | 'week' | 'month' | 'all';
  selectedDayKey?: string | null;
  now?: Date;
  monthKey?: string;
}): Period {
  const now = opts.now ?? new Date();
  if (opts.selectedDayKey) {
    const day = opts.selectedDayKey;
    return { kind: 'day', includes: (k) => k === day };
  }
  switch (opts.filter) {
    case 'today': {
      const today = toDateKey(now);
      return { kind: 'today', includes: (k) => k === today };
    }
    case 'week': {
      const keys = new Set(weekDateKeys(now));
      return { kind: 'week', includes: (k) => keys.has(k) };
    }
    case 'month': {
      const prefix = opts.monthKey ?? toMonthKey(now);
      return { kind: 'month', monthPrefix: prefix, includes: (k) => k.startsWith(prefix) };
    }
    default:
      return { kind: 'all', includes: () => true };
  }
}

export function filterBillsInPeriod(bills: BillWithItems[], period: Period): BillWithItems[] {
  return bills.filter((b) => b?.bill && period.includes(toDateKey(Number(b.bill.timestamp) || 0)));
}

// ---------- Sales ----------

export interface SalesSummary {
  count: number;
  /** Sum of bill totals (what customers paid, GST included). */
  grossCollected: number;
  taxCollected: number;
  discounts: number;
  /** grossCollected − taxCollected. Used as revenue for profit. */
  netSalesExTax: number;
  cash: number;
  upi: number;
  other: number;
}

export function summarizeSales(bills: BillWithItems[]): SalesSummary {
  let gross = 0, tax = 0, disc = 0, cash = 0, upi = 0, other = 0;
  for (const entry of bills) {
    const b = entry?.bill;
    if (!b) continue;
    const t = toPaise(b.totalAmount);
    gross += t;
    tax += toPaise(b.taxAmount);
    disc += toPaise(b.discountAmount);
    if (b.paymentMode === 'CASH') cash += t;
    else if (b.paymentMode === 'UPI') upi += t;
    else other += t;
  }
  return {
    count: bills.length,
    grossCollected: fromPaise(gross),
    taxCollected: fromPaise(tax),
    discounts: fromPaise(disc),
    netSalesExTax: fromPaise(gross - tax),
    cash: fromPaise(cash),
    upi: fromPaise(upi),
    other: fromPaise(other)
  };
}

// ---------- Food (recipe) cost ----------

export interface RawMaterialLine {
  name: string;
  qtySold: number;
  unitCost: number;
  totalCost: number;
  hasRecipe: boolean;
}

/**
 * Builds item-name → recipe lookup. `menuSources` are in priority order:
 * the first list (current menu) wins over later ones (older saved copies,
 * which let bills of renamed items still find their recipe).
 */
export function buildRecipeNameIndex(recipes: RecipeMap, menuSources: MenuNameRef[][]): Record<string, ItemRecipe> {
  const index: Record<string, ItemRecipe> = {};
  for (let i = menuSources.length - 1; i >= 0; i--) {
    for (const m of menuSources[i] || []) {
      const rec = m && recipes[Number(m.id)];
      if (rec && m.name) index[String(m.name).trim().toLowerCase()] = rec;
    }
  }
  return index;
}

export function computeRecipeCost(
  bills: BillWithItems[],
  recipes: RecipeMap,
  menuSources: MenuNameRef[][]
): { total: number; items: RawMaterialLine[] } {
  const byName = buildRecipeNameIndex(recipes, menuSources);
  let totalPaise = 0;
  const map: Record<string, RawMaterialLine & { totalPaise: number }> = {};

  for (const entry of bills) {
    for (const line of Array.isArray(entry?.items) ? entry.items : []) {
      const l = line as unknown as Record<string, unknown>;
      const itemId = Number(l.itemId ?? l.menuItemId ?? 0) || 0;
      const itemName = String(l.itemName || l.name || `Item #${itemId}`);
      const qty = Number(l.quantity ?? l.qty ?? 0) || 0;
      const recipe = (itemId > 0 ? recipes[itemId] : undefined) || byName[itemName.trim().toLowerCase()];
      const unitCost = calculateRecipeCost(recipe);
      const linePaise = Math.round(toPaise(unitCost) * qty);
      totalPaise += linePaise;

      const key = `${itemId}_${itemName}`;
      if (!map[key]) {
        map[key] = { name: itemName, qtySold: 0, unitCost, totalCost: 0, totalPaise: 0, hasRecipe: Boolean(recipe && unitCost > 0) };
      }
      map[key].qtySold += qty;
      map[key].totalPaise += linePaise;
    }
  }

  const items = Object.values(map)
    .map(({ totalPaise: p, ...rest }) => ({ ...rest, totalCost: fromPaise(p) }))
    .sort((a, b) => b.totalCost - a.totalCost || b.qtySold - a.qtySold);
  return { total: fromPaise(totalPaise), items };
}

// ---------- Staff, overhead, purchases ----------

export function computeStaffCost(
  khata: StaffKhataEntry[],
  salaryPayments: SalaryPaymentRecord[],
  period: Period
): { khataCost: number; salaryCost: number; total: number } {
  let k = 0, s = 0;
  for (const e of Array.isArray(khata) ? khata : []) {
    if (e && typeof e.dateStr === 'string' && period.includes(e.dateStr)) k += toPaise(e.amount);
  }
  for (const p of Array.isArray(salaryPayments) ? salaryPayments : []) {
    if (p && typeof p.paidDate === 'string' && period.includes(p.paidDate)) s += toPaise(p.netPaid);
  }
  return { khataCost: fromPaise(k), salaryCost: fromPaise(s), total: fromPaise(k + s) };
}

/** Fixed monthly overhead: Month view = that month, All Time = all months, others = 0. */
export function overheadForPeriod(overheadByMonth: Record<string, unknown>, period: Period): number {
  if (period.kind === 'month' && period.monthPrefix) {
    return fromPaise(Math.max(0, toPaise(overheadByMonth?.[period.monthPrefix])));
  }
  if (period.kind === 'all') {
    let t = 0;
    for (const v of Object.values(overheadByMonth || {})) t += Math.max(0, toPaise(v));
    return fromPaise(t);
  }
  return 0;
}

export function purchaseTotalForPeriod(ledger: DailyPurchaseLedger, period: Period): number {
  let t = 0;
  for (const [dateKey, day] of Object.entries(ledger || {})) {
    if (!period.includes(dateKey) || !day || typeof day !== 'object') continue;
    for (const ent of Object.values(day)) {
      t += Math.round((Number(ent?.qty) || 0) * toPaise(ent?.rate));
    }
  }
  return fromPaise(t);
}

// ---------- Profit ----------

export interface ProfitInput {
  /** Bills already limited to the period. */
  bills: BillWithItems[];
  period: Period;
  recipes: RecipeMap;
  menuSources: MenuNameRef[][];
  staffKhata: StaffKhataEntry[];
  salaryPayments: SalaryPaymentRecord[];
  overheadByMonth: Record<string, unknown>;
  purchaseLedger: DailyPurchaseLedger;
  partnerSharePct?: number;
  /** true only if the business is GST-registered and pays GST to the government. Default false. */
  gstRegistered?: boolean;
  /** Phase 4b: refunds; those dated in the period reduce revenue. */
  refunds?: RefundRef[];
  /**
   * Phase 4c: expense book. When given, it replaces overheadByMonth:
   * day expenses count in any period containing their date; monthly fixed
   * ones count in Month (that month) and All Time, like the old overhead.
   */
  expenses?: ExpenseRef[];
}

export interface ProfitResult {
  sales: SalesSummary;
  /** Revenue used for profit: sales − refunds in the period (GST excluded only when gstRegistered). */
  revenue: number;
  /** Refunds made in the period. */
  refunds: number;
  recipeMakingCost: number;
  rawMaterialItems: RawMaterialLine[];
  staffKhataCost: number;
  staffSalaryCost: number;
  staffExpense: number;
  /** Monthly fixed expenses (old "Fixed Expense") in the period. */
  overhead: number;
  /** Day expenses (expense book) in the period. */
  dayExpenses: number;
  totalExpenses: number;
  netProfit: number;
  partnerShare5: number;
  ownerShare95: number;
  /** Reference only; not part of totalExpenses. */
  purchaseLedgerTotal: number;
}

export function computeProfit(input: ProfitInput): ProfitResult {
  const sales = summarizeSales(input.bills);
  const recipe = computeRecipeCost(input.bills, input.recipes, input.menuSources);
  const staff = computeStaffCost(input.staffKhata, input.salaryPayments, input.period);
  let overhead: number;
  let dayExpensesP = 0;
  if (input.expenses) {
    let monthlyP = 0;
    for (const e of input.expenses) {
      if (!e) continue;
      if (e.kind === 'monthly') {
        const m = e.month ?? String(e.dateKey).slice(0, 7);
        if (input.period.kind === 'all' || (input.period.kind === 'month' && input.period.monthPrefix === m)) monthlyP += Math.max(0, toPaise(e.amount));
      } else if (input.period.includes(e.dateKey)) {
        dayExpensesP += Math.max(0, toPaise(e.amount));
      }
    }
    overhead = fromPaise(monthlyP);
  } else {
    overhead = overheadForPeriod(input.overheadByMonth, input.period);
  }

  const expensesPaise = toPaise(recipe.total) + toPaise(staff.total) + toPaise(overhead) + dayExpensesP;
  let refundP = 0;
  let refundTaxP = 0;
  for (const r of input.refunds ?? []) {
    if (!r || !input.period.includes(r.dateKey)) continue;
    refundP += toPaise(r.amount);
    refundTaxP += toPaise(r.tax ?? 0);
  }
  const revenue = fromPaise(
    input.gstRegistered ? toPaise(sales.netSalesExTax) - (refundP - refundTaxP) : toPaise(sales.grossCollected) - refundP
  );
  const netPaise = toPaise(revenue) - expensesPaise;
  const netProfit = fromPaise(netPaise);
  const pct = input.partnerSharePct ?? PARTNER_SHARE_PCT;
  const partnerShare5 = netPaise > 0 ? percentOf(netProfit, pct) : 0;
  const ownerShare95 = netPaise > 0 ? fromPaise(netPaise - toPaise(partnerShare5)) : netProfit;

  return {
    sales,
    revenue,
    refunds: fromPaise(refundP),
    recipeMakingCost: recipe.total,
    rawMaterialItems: recipe.items,
    staffKhataCost: staff.khataCost,
    staffSalaryCost: staff.salaryCost,
    staffExpense: staff.total,
    overhead,
    dayExpenses: fromPaise(dayExpensesP),
    totalExpenses: fromPaise(expensesPaise),
    netProfit,
    partnerShare5,
    ownerShare95,
    purchaseLedgerTotal: purchaseTotalForPeriod(input.purchaseLedger, input.period)
  };
}
