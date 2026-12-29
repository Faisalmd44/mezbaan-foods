// Phase 1: finance correctness.
import { storage, resetEnv } from './support/browserEnv';
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { toPaise, sumRupees, percentOf, roundRupees } from '../src/finance/money';
import { computeBillTotals } from '../src/finance/billTotals';
import {
  computeProfit,
  makePeriod,
  filterBillsInPeriod,
  summarizeSales,
  weekDateKeys,
  type ProfitInput,
  type SalaryPaymentRecord
} from '../src/finance/profit';
import { loadMenuNameSources } from '../src/finance/sources';
import { loadCustomerKhata, addCustomerKhataTx } from '../src/utils/customerKhata';
import type { BillWithItems } from '../src/types';
import type { RecipeMap } from '../src/utils/recipeCosting';
import type { StaffKhataEntry } from '../src/utils/staffKhata';
import { legacyProfit } from './support/legacyProfit';

beforeEach(() => resetEnv());

// ---------- money ----------

test('toPaise handles float noise, strings and junk', () => {
  assert.equal(toPaise(1.005), 101);
  assert.equal(toPaise(0.1 + 0.2), 30);
  assert.equal(toPaise('15000'), 1500000);
  assert.equal(toPaise(''), 0);
  assert.equal(toPaise(undefined), 0);
  assert.equal(toPaise(NaN), 0);
  assert.equal(toPaise(-12.345), -1234); // half away from zero after noise removal: -1234.5 → -1234 (Math.round)
});

test('sumRupees is exact where float addition drifts', () => {
  const values = Array(10).fill(0.1);
  assert.notEqual(values.reduce((a, b) => a + b, 0), 1);
  assert.equal(sumRupees(values), 1);
});

test('percentOf rounds to the paisa', () => {
  assert.equal(percentOf(333, 5), 16.65);
  assert.equal(percentOf(333.33, 5), 16.67);
  assert.equal(percentOf(176, 5), 8.8);
  assert.equal(roundRupees(142.85000000000002), 142.85);
});

// ---------- bill totals (POS + AI) ----------

function oldPosTotals(lineTotals: number[], discountPercent: number, discountFlatText: string, applyGst: boolean, gstRate: number) {
  const subtotal = lineTotals.reduce((s, v) => s + v, 0);
  const flatVal = parseFloat(discountFlatText);
  const discountAmount = !isNaN(flatVal) && flatVal > 0 ? Math.min(subtotal, flatVal) : subtotal * (discountPercent / 100);
  const taxableAmount = Math.max(0, subtotal - discountAmount);
  const taxRate = applyGst ? gstRate : 0;
  const taxAmount = applyGst ? taxableAmount * (taxRate / 100) : 0;
  return { subtotal, discountAmount, taxRate, taxAmount, total: Math.max(0, taxableAmount + taxAmount) };
}

test('computeBillTotals matches the old POS formula to the paisa', () => {
  const carts = [[240, 100], [99], [120, 130, 60, 10], [333], [1999, 1]];
  const discounts: [number, string][] = [[0, ''], [10, ''], [7, ''], [0, '50'], [15, '25'], [0, '5000']];
  for (const lines of carts) {
    for (const [pct, flat] of discounts) {
      for (const [gst, rate] of [[true, 5], [true, 12], [true, 18], [false, 5]] as [boolean, number][]) {
        const oldT = oldPosTotals(lines, pct, flat, gst, rate);
        const newT = computeBillTotals({ lineTotals: lines, discountPercent: pct, discountFlat: parseFloat(flat), gstEnabled: gst, gstRate: rate });
        const ctx = JSON.stringify({ lines, pct, flat, gst, rate });
        assert.equal(newT.subtotal, oldT.subtotal, ctx);
        assert.equal(newT.taxRate, oldT.taxRate, ctx);
        assert.ok(Math.abs(newT.discountAmount - oldT.discountAmount) < 0.006, ctx);
        assert.ok(Math.abs(newT.taxAmount - oldT.taxAmount) < 0.011, ctx);
        assert.ok(Math.abs(newT.total - oldT.total) < 0.011, ctx);
        assert.equal(newT.total, roundRupees(newT.total), `total is whole paise ${ctx}`);
      }
    }
  }
});

test('computeBillTotals: example bill 2× Zinger + 1× Paneer at 5% GST', () => {
  const t = computeBillTotals({ lineTotals: [240, 100], gstEnabled: true, gstRate: 5 });
  assert.deepEqual(t, { subtotal: 340, discountAmount: 0, taxableAmount: 340, taxRate: 5, taxAmount: 17, total: 357 });
});

test('computeBillTotals: 7% discount on ₹333 stores whole paise (old code stored 23.310000000000002)', () => {
  const t = computeBillTotals({ lineTotals: [333], discountPercent: 7, gstEnabled: true, gstRate: 5 });
  assert.equal(t.discountAmount, 23.31);
  assert.equal(t.taxAmount, 15.48); // 5% of 309.69 = 15.4845
  assert.equal(t.total, 325.17);
});

// ---------- profit fixture ----------
// "Now" is Wed 18 Nov 2026, 3 pm. Week = Mon 16 – Sun 22 Nov.
const NOW = new Date(2026, 10, 18, 15, 0);

function bill(no: string, date: Date, mode: 'CASH' | 'UPI', taxRate: number,
  lines: { itemId: number; name: string; qty: number; price: number }[]): BillWithItems {
  const ts = date.getTime();
  const subtotal = lines.reduce((s, l) => s + l.qty * l.price, 0);
  const taxAmount = Math.round(subtotal * taxRate) / 100;
  return {
    bill: { id: ts, billNumber: no, timestamp: ts, subtotal, taxRate, taxAmount, discountAmount: 0,
      totalAmount: subtotal + taxAmount, paymentMode: mode, cashReceived: null, changeGiven: null,
      staffName: 'Admin', itemCount: lines.reduce((s, l) => s + l.qty, 0) },
    items: lines.map((l, i) => ({ id: ts + i + 1, billId: ts, itemId: l.itemId, itemName: l.name,
      quantity: l.qty, unitPrice: l.price, lineTotal: l.qty * l.price }))
  };
}

const BILLS: BillWithItems[] = [
  // Today, 5% GST: 340 + 17 = 357
  bill('MZB-20261118-0001', new Date(2026, 10, 18, 13), 'CASH', 5, [
    { itemId: 1, name: 'Chicken Zinger Burger', qty: 2, price: 120 },
    { itemId: 2, name: 'Paneer Burger', qty: 1, price: 100 }
  ]),
  // Earlier this month, no GST, old record without itemId (matched by name)
  bill('MZB-20261110-0001', new Date(2026, 10, 10, 19), 'UPI', 0, [
    { itemId: 0, name: 'Paneer Burger', qty: 1, price: 100 }
  ]),
  // Last month, 5% GST: 120 + 6 = 126
  bill('MZB-20261030-0001', new Date(2026, 9, 30, 20), 'CASH', 5, [
    { itemId: 1, name: 'Chicken Zinger Burger', qty: 1, price: 120 }
  ])
];

const RECIPES: RecipeMap = {
  1: { menuItemId: 1, packagingCost: 4, updatedAt: 0, ingredients: [
    { id: 'a', purchaseItemId: 'ru_bun', name: 'Bun', unitHint: '1 pc', rate: 10, qtyUsed: 1 },
    { id: 'b', purchaseItemId: 'ru_patty', name: 'Patty', unitHint: '1 pc', rate: 28, qtyUsed: 1 }
  ] }, // 42
  2: { menuItemId: 2, packagingCost: 4, updatedAt: 0, ingredients: [
    { id: 'c', purchaseItemId: 'ru_paneer', name: 'Paneer', unitHint: '1 pc', rate: 26, qtyUsed: 1 }
  ] } // 30
};
const MENU = [
  { id: 1, categoryId: 1, name: 'Chicken Zinger Burger', price: 120, isVeg: false, isAvailable: true, sortOrder: 0 },
  { id: 2, categoryId: 1, name: 'Paneer Burger', price: 100, isVeg: true, isAvailable: true, sortOrder: 1 }
];
const KHATA: StaffKhataEntry[] = [
  { id: 1, staffId: 7, staffName: 'Imran', type: 'ADVANCE', amount: 50, description: '', dateStr: '2026-11-18', timestamp: 0 },
  { id: 2, staffId: 7, staffName: 'Imran', type: 'FOOD', amount: 80, description: '', dateStr: '2026-11-03', timestamp: 0 },
  { id: 3, staffId: 7, staffName: 'Imran', type: 'ADVANCE', amount: 200, description: '', dateStr: '2026-10-25', timestamp: 0 }
];
const SALARY: SalaryPaymentRecord[] = [{ id: 's1', staffId: 7, month: '2026-10', netPaid: 9000, paidDate: '2026-11-01' }];
const OVERHEAD = { '2026-11': '15000', '2026-10': '12000' };
const PURCHASES = { '2026-11-18': { p_onion: { itemId: 'p_onion', qty: 5, rate: 60 } } };

function seedStorage() {
  storage.setItem('mezban_menu_items', JSON.stringify(MENU));
  storage.setItem('mezbaan_item_recipes_v1', JSON.stringify(RECIPES));
  storage.setItem('mezbaan_staff_khata_entries', JSON.stringify(KHATA));
  storage.setItem('mezbaan_staff_salary_payments', JSON.stringify(SALARY));
}

function profitFor(filter: 'today' | 'week' | 'month' | 'all', selectedDayKey: string | null = null, gstRegistered = false) {
  const period = makePeriod({ filter, selectedDayKey, now: NOW });
  const input: ProfitInput = {
    bills: filterBillsInPeriod(BILLS, period),
    period,
    recipes: RECIPES,
    menuSources: loadMenuNameSources(),
    staffKhata: KHATA,
    salaryPayments: SALARY,
    overheadByMonth: OVERHEAD,
    purchaseLedger: PURCHASES,
    gstRegistered
  };
  return computeProfit(input);
}

test('week is Monday to Sunday', () => {
  assert.deepEqual(weekDateKeys(NOW), ['2026-11-16', '2026-11-17', '2026-11-18', '2026-11-19', '2026-11-20', '2026-11-21', '2026-11-22']);
  assert.deepEqual(weekDateKeys(new Date(2026, 10, 22, 10)), weekDateKeys(NOW), 'Sunday belongs to the week that started Monday');
});

test('month profit: GST kept in revenue (not registered), recipe cost by itemId and by name, staff counted, purchases not added', () => {
  seedStorage();
  const p = profitFor('month');
  assert.equal(p.sales.grossCollected, 457);   // 357 + 100
  assert.equal(p.sales.taxCollected, 17);
  assert.equal(p.revenue, 457);                // not GST-registered: GST collected is income
  assert.equal(p.recipeMakingCost, 144);       // 2×42 + 30 + 30 (name match)
  assert.equal(p.staffKhataCost, 130);         // 50 advance + 80 food in Nov
  assert.equal(p.staffSalaryCost, 9000);       // October salary, paid 1 Nov
  assert.equal(p.staffExpense, 9130);
  assert.equal(p.overhead, 15000);
  assert.equal(p.totalExpenses, 24274);        // 144 + 9130 + 15000; purchases (300) NOT included
  assert.equal(p.purchaseLedgerTotal, 300);
  assert.equal(p.netProfit, -23817);
  assert.equal(p.partnerShare5, 0);
  assert.equal(p.ownerShare95, -23817);
});

test('today profit: only today’s bills and staff entries; no overhead or salary', () => {
  seedStorage();
  const p = profitFor('today');
  assert.equal(p.revenue, 357);
  assert.equal(p.recipeMakingCost, 114);
  assert.equal(p.staffExpense, 50);
  assert.equal(p.overhead, 0);
  assert.equal(p.netProfit, 193);              // 357 − 114 − 50
  assert.equal(p.partnerShare5, 9.65);
  assert.equal(p.ownerShare95, 183.35);
  assert.equal(p.partnerShare5 + p.ownerShare95, p.netProfit);
});

test('week and single-day views use the same date rule', () => {
  seedStorage();
  assert.equal(profitFor('week').netProfit, 193);   // 10 Nov bill and 1 Nov salary are outside the week
  const day = profitFor('week', '2026-11-03');      // tapped a day with only a food entry
  assert.equal(day.revenue, 0);
  assert.equal(day.staffExpense, 80);
  assert.equal(day.netProfit, -80);
});

test('all-time profit adds every month', () => {
  seedStorage();
  const p = profitFor('all');
  assert.equal(p.revenue, 583);
  assert.equal(p.recipeMakingCost, 186);
  assert.equal(p.staffExpense, 9330);          // 50 + 80 + 200 + 9000
  assert.equal(p.overhead, 27000);
  assert.equal(p.netProfit, -35933);
});

test('renamed item: bill still finds its recipe via an older saved menu copy', () => {
  seedStorage();
  // Item 9 was renamed and later deleted; its recipe and an old menu copy remain.
  storage.setItem('mezbaan_menu_items', JSON.stringify([{ id: 9, name: 'Old Special' }]));
  const recipes: RecipeMap = { ...RECIPES, 9: { ...RECIPES[2], menuItemId: 9 } };
  const b = bill('MZB-20261118-0002', new Date(2026, 10, 18, 14), 'CASH', 0, [{ itemId: 0, name: 'Old Special', qty: 3, price: 90 }]);
  const period = makePeriod({ filter: 'today', now: NOW });
  const p = computeProfit({ bills: [b], period, recipes, menuSources: loadMenuNameSources(), staffKhata: [], salaryPayments: [], overheadByMonth: {}, purchaseLedger: {} });
  assert.equal(p.recipeMakingCost, 90);
  assert.equal(p.rawMaterialItems[0].hasRecipe, true);
});

test('summarizeSales splits cash, UPI and other in paise', () => {
  const s = summarizeSales(BILLS);
  assert.equal(s.cash, 483);
  assert.equal(s.upi, 100);
  assert.equal(s.other, 0);
  assert.equal(s.count, 3);
});

// ---------- what changed vs. the old formula (documented, on the same data) ----------

test('old vs new on the same month data (documents the Phase 1 change)', () => {
  seedStorage();
  const period = makePeriod({ filter: 'month', now: NOW });
  const old = legacyProfit(filterBillsInPeriod(BILLS, period), 'month', null, OVERHEAD, NOW);
  const neu = profitFor('month');

  assert.equal(old.revenue, 457, 'old: revenue = bill totals (same as new, since not GST-registered)');
  assert.equal(old.recipeMakingCost, 0, 'old: recipe lookup used the bill line id, and a menu key that does not exist');
  assert.equal(old.staffExpense, 0, 'old: staff khata and salary always read as 0');
  assert.equal(old.netProfit, -14543);

  assert.equal(neu.revenue, 457, 'unchanged: not GST-registered');
  assert.equal(neu.recipeMakingCost, 144);
  assert.equal(neu.staffExpense, 9130);
  assert.equal(neu.netProfit, -23817);
});

test('old vs new on today data: partner share drops by the missing costs', () => {
  seedStorage();
  const period = makePeriod({ filter: 'today', now: NOW });
  const old = legacyProfit(filterBillsInPeriod(BILLS, period), 'today', null, OVERHEAD, NOW);
  const neu = profitFor('today');
  assert.equal(old.netProfit, 357);
  assert.equal(old.partnerShare5, 17.85);
  assert.equal(neu.netProfit, 193);
  assert.equal(neu.partnerShare5, 9.65);
});

test('GST-registered business: GST collected is excluded from revenue', () => {
  seedStorage();
  const today = profitFor('today', null, true);
  assert.equal(today.revenue, 340);            // 357 − 17 GST
  assert.equal(today.netProfit, 176);
  assert.equal(today.partnerShare5, 8.8);
  assert.equal(profitFor('month', null, true).revenue, 440);
});

// ---------- customer khata: old AI entries ----------

test('old AI udhaar entries (type DEBIT) now count as UDHAAR, keeping all fields', () => {
  storage.setItem('mezbaan_customer_khata_tx', JSON.stringify([
    { id: 'ai-1763450000000', customerName: 'Rahman', amount: 850, type: 'DEBIT', note: 'Zinger x2', date: '2026-11-18', createdAt: 1763450000000 },
    { id: 5, customerName: 'Rahman', type: 'PAYMENT', amount: 300, description: 'cash', dateStr: '2026-11-19', timestamp: 2 }
  ]));
  const list = loadCustomerKhata();
  const ai = list.find((t) => String(t.id).startsWith('ai-'))! as any;
  assert.equal(ai.type, 'UDHAAR');
  assert.equal(ai.description, 'Zinger x2');
  assert.equal(ai.dateStr, '2026-11-18');
  assert.equal(ai.timestamp, 1763450000000);
  assert.equal(ai.note, 'Zinger x2', 'original fields kept');
  const balance = list.reduce((s, t) => s + (t.type === 'UDHAAR' ? t.amount : -t.amount), 0);
  assert.equal(balance, 550, 'before the fix this read as −1150');

  // Adding a new entry rewrites the list; the old entry stays correct.
  addCustomerKhataTx('Zaid', 'UDHAAR', 100, '');
  assert.equal(loadCustomerKhata().filter((t) => t.type === 'UDHAAR').length, 2);
});
