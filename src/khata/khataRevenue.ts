// Phase 4a: khata sales count as revenue on the day of the sale.
//
// Two modes (KEYS.KHATA_REVENUE_MODE):
//   'payment' (old, until the Admin approves the conversion):
//      udhaar sales create no bill; a payment creates a "Khata Recovery"
//      (KHT-…) sales bill on the day it is paid.
//   'sale' (new):
//      a khata sale is a bill (payment mode CUSTOMER_KHATA / STAFF_KHATA)
//      with its items and recipe cost, linked to the khata entry; a
//      payment only reduces the balance (no bill), so nothing is counted twice.
//
// Switching needs a one-time conversion of existing records, reviewed by the
// Admin first (buildConversionPlan → applyConversion).
import type { BillItem, BillWithItems, CartLine, MenuItem, PaymentMode } from '../types';
import { kv, readJson, writeJson } from '../data/persistence';
import { KEYS } from '../data/keys';
import { getBills, getMenuItems, createKhataRecoveryBill } from '../data/storage';
import { addCustomerKhataTx, loadCustomerKhata, type CustomerKhataTx } from '../utils/customerKhata';
import { addStaffKhataEntry, loadStaffKhata, type StaffKhataEntry } from '../utils/staffKhata';
import { appendAudit } from '../audit/audit';
import { fromPaise, toPaise } from '../finance/money';
import { toDateKey } from '../finance/profit';

export type KhataRevenueMode = 'payment' | 'sale';

let cachedMode: KhataRevenueMode | null = null;

/** Current mode. A device with nothing to convert switches to 'sale' by itself. */
export function getKhataRevenueMode(): KhataRevenueMode {
  const stored = kv.getItem(KEYS.KHATA_REVENUE_MODE);
  if (stored === 'sale') return 'sale';
  if (cachedMode) return cachedMode;
  const plan = buildConversionPlan();
  if (plan.isEmpty) {
    kv.setItem(KEYS.KHATA_REVENUE_MODE, 'sale');
    cachedMode = 'sale';
    return 'sale';
  }
  cachedMode = 'payment';
  return 'payment';
}

/** Test helper. */
export function resetKhataModeCache(): void {
  cachedMode = null;
}

// ---------- live recording ----------

type OrderFn = (
  subtotal: number, taxRate: number, taxAmount: number, discountAmount: number, totalAmount: number,
  paymentMode: PaymentMode, cashReceived: number | null, changeGiven: number | null, staffName: string,
  cartLines: CartLine[], customerName?: string
) => { billNumber: string };

export interface KhataSaleInput {
  totals: { subtotal: number; taxRate: number; taxAmount: number; discountAmount: number; total: number };
  cartLines: CartLine[];
  staffName: string;
  /** App's order handler (saves bill, deducts stock, syncs Sheet). */
  createOrder: OrderFn;
}

const summary = (lines: CartLine[]) => lines.map((l) => `${l.name} x${l.quantity}`).join(', ');

/** POS / AI "Customer Khata" checkout. */
export function recordCustomerKhataSale(input: KhataSaleInput & { customerName: string; phone?: string }): { billNumber?: string } {
  const desc = summary(input.cartLines);
  if (getKhataRevenueMode() === 'payment') {
    addCustomerKhataTx(input.customerName, 'UDHAAR', input.totals.total, desc, input.phone);
    return {};
  }
  const t = input.totals;
  const r = input.createOrder(t.subtotal, t.taxRate, t.taxAmount, t.discountAmount, t.total, 'CUSTOMER_KHATA', null, null, input.staffName, input.cartLines, input.customerName);
  addCustomerKhataTx(input.customerName, 'UDHAAR', t.total, desc, input.phone, undefined, { billNumber: r.billNumber });
  return { billNumber: r.billNumber };
}

/** POS "Staff Khata" checkout (staff food, deducted from salary). */
export function recordStaffFoodSale(input: KhataSaleInput & { staffId: number; staffMemberName: string }): { billNumber?: string } {
  const desc = summary(input.cartLines);
  if (getKhataRevenueMode() === 'payment') {
    addStaffKhataEntry(input.staffId, input.staffMemberName, 'FOOD', input.totals.total, desc);
    return {};
  }
  const t = input.totals;
  const r = input.createOrder(t.subtotal, t.taxRate, t.taxAmount, t.discountAmount, t.total, 'STAFF_KHATA', null, null, input.staffName, input.cartLines, input.staffMemberName);
  addStaffKhataEntry(input.staffId, input.staffMemberName, 'FOOD', t.total, desc, undefined, { billNumber: r.billNumber });
  return { billNumber: r.billNumber };
}

/** Sales → Customer Khata: manual udhaar or payment (JAMA). */
export function recordManualKhataEntry(input: {
  customerName: string; type: 'UDHAAR' | 'PAYMENT'; amount: number; description: string;
  phone?: string; dateStr?: string; paymentMode: 'CASH' | 'UPI'; staffName: string;
}): void {
  const mode = getKhataRevenueMode();
  if (input.type === 'PAYMENT') {
    addCustomerKhataTx(input.customerName, 'PAYMENT', input.amount, `${input.description} (${input.paymentMode})`, input.phone, input.dateStr, { paymentMode: input.paymentMode });
    if (mode === 'payment') createKhataRecoveryBill(input.customerName, input.amount, input.paymentMode, input.dateStr);
    return;
  }
  if (mode === 'payment') {
    addCustomerKhataTx(input.customerName, 'UDHAAR', input.amount, input.description, input.phone, input.dateStr);
    return;
  }
  const bill = buildDatedSaleBill({
    prefix: 'KHS', date: input.dateStr, amount: input.amount, description: input.description,
    paymentMode: 'CUSTOMER_KHATA', customerName: input.customerName, staffName: input.staffName,
    existingNumbers: new Set(getBills().map((b) => b.bill.billNumber)), menu: getMenuItems()
  });
  insertBills([bill]);
  appendAudit('bill.create', { target: bill.bill.billNumber, amount: input.amount, details: { paymentMode: 'CUSTOMER_KHATA', kind: 'manual-udhaar', customer: input.customerName } });
  addCustomerKhataTx(input.customerName, 'UDHAAR', input.amount, input.description, input.phone, input.dateStr, { billNumber: bill.bill.billNumber });
}

function insertBills(newBills: BillWithItems[]): void {
  const all = [...newBills, ...getBills()].sort((a, b) => b.bill.timestamp - a.bill.timestamp);
  writeJson(KEYS.BILLS, all);
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(new CustomEvent('mezbaan-bills-updated', { detail: all }));
  }
}

// ---------- building a bill for a past khata entry ----------

/** Parses "Zinger Burger x2, Campa x1" into menu lines; null if any part is unknown. */
export function parseItemsSummary(text: string, menu: MenuItem[]): { item: MenuItem; qty: number }[] | null {
  const parts = String(text || '').split(',').map((p) => p.trim()).filter(Boolean);
  if (!parts.length) return null;
  const byName = new Map(menu.map((m) => [m.name.trim().toLowerCase(), m]));
  const out: { item: MenuItem; qty: number }[] = [];
  for (const part of parts) {
    const m = part.match(/^(.*?)\s*x\s*(\d+)$/i);
    if (!m) return null;
    const item = byName.get(m[1].trim().toLowerCase());
    if (!item) return null;
    out.push({ item, qty: Number(m[2]) });
  }
  return out;
}

export function buildDatedSaleBill(input: {
  prefix: 'KHS' | 'STF'; date?: string; timestamp?: number; amount: number; description: string;
  paymentMode: 'CUSTOMER_KHATA' | 'STAFF_KHATA'; customerName: string; staffName: string;
  existingNumbers: Set<string>; menu: MenuItem[];
}): BillWithItems {
  const day = input.date && /^\d{4}-\d{2}-\d{2}$/.test(input.date) ? input.date : toDateKey(input.timestamp ?? Date.now());
  const [y, mo, d] = day.split('-').map(Number);
  const base = input.timestamp && toDateKey(input.timestamp) === day ? new Date(input.timestamp) : new Date(y, mo - 1, d, 12, 0, 0);
  const ts = base.getTime();
  const ymd = day.replace(/-/g, '');
  let n = 1;
  let billNumber = `${input.prefix}-${ymd}-${String(n).padStart(4, '0')}`;
  while (input.existingNumbers.has(billNumber)) billNumber = `${input.prefix}-${ymd}-${String(++n).padStart(4, '0')}`;
  input.existingNumbers.add(billNumber);

  const amountP = toPaise(input.amount);
  const parsed = parseItemsSummary(input.description, input.menu);
  let items: BillItem[];
  let subtotalP: number;
  if (parsed) {
    items = parsed.map((p, i) => ({
      id: ts + i + 1, billId: ts, itemId: p.item.id, itemName: p.item.name, quantity: p.qty,
      unitPrice: p.item.price, lineTotal: fromPaise(toPaise(p.item.price) * p.qty)
    }));
    subtotalP = items.reduce((s, l) => s + toPaise(l.lineTotal), 0);
  } else {
    items = [{ id: ts + 1, billId: ts, itemId: 0, itemName: `Khata: ${input.description || 'Udhaar'}`, quantity: 1, unitPrice: input.amount, lineTotal: input.amount }];
    subtotalP = amountP;
  }
  // Menu prices may differ from what was charged (GST, discount, old prices):
  // the difference is shown as tax (charged more) or discount (charged less).
  const diff = amountP - subtotalP;
  const taxAmount = diff > 0 ? fromPaise(diff) : 0;
  const discountAmount = diff < 0 ? fromPaise(-diff) : 0;
  return {
    bill: {
      id: ts, billNumber, timestamp: ts, subtotal: fromPaise(subtotalP),
      taxRate: diff > 0 && subtotalP > 0 ? Math.round((diff / subtotalP) * 10000) / 100 : 0,
      taxAmount, discountAmount, totalAmount: input.amount, paymentMode: input.paymentMode,
      cashReceived: null, changeGiven: null, staffName: input.staffName, customerName: input.customerName,
      itemCount: items.reduce((s, l) => s + l.quantity, 0), gstin: ''
    },
    items
  };
}

// ---------- one-time conversion ----------

export interface ConversionPlan {
  isEmpty: boolean;
  /** "Khata Recovery" bills: payments that were counted as sales. Removed (the payment stays in khata). */
  removeRecoveryBills: { billNumber: string; date: string; customer: string; amount: number; paymentMode: string }[];
  /** Customer udhaar with no bill: becomes a sale on its own date. */
  udhaarToSales: { txId: string; customer: string; date: string; amount: number; description: string; itemsMatched: boolean }[];
  /** Staff food with no bill: becomes a sale (staff khata) on its own date. */
  staffFoodToSales: { entryId: string; staff: string; date: string; amount: number; description: string; itemsMatched: boolean }[];
  /** Old AI "khata" bills saved as CASH with missing item names: relabelled as khata sales. */
  aiCashBillsToKhata: { billNumber: string; date: string; customer: string; amount: number; txId: string }[];
  /** Sales total (bill totals) per month, before and after. */
  monthly: { month: string; before: number; after: number }[];
  totals: { before: number; after: number };
}

const isRecoveryBill = (b: BillWithItems) =>
  String(b.bill.billNumber || '').startsWith('KHT-') && b.items.length === 1 && Number(b.items[0]?.itemId) === 99999;

const hasNoItemNames = (b: BillWithItems) =>
  b.items.length > 0 && b.items.every((i) => !(i as any).itemName && !(i as any).name);

interface Working {
  bills: BillWithItems[];
  cust: CustomerKhataTx[];
  staff: StaffKhataEntry[];
  archive: BillWithItems[];
  plan: ConversionPlan;
}

function compute(): Working {
  const bills = getBills();
  const cust = loadCustomerKhata().map((t) => ({ ...t }));
  const staff = loadStaffKhata().map((e) => ({ ...e }));
  const menu = getMenuItems();
  const numbers = new Set(bills.map((b) => b.bill.billNumber));
  const plan: ConversionPlan = {
    isEmpty: true, removeRecoveryBills: [], udhaarToSales: [], staffFoodToSales: [], aiCashBillsToKhata: [],
    monthly: [], totals: { before: 0, after: 0 }
  };
  const archive: BillWithItems[] = [];
  let out = bills.slice();

  // 1. Recovery bills → removed; matching payment gets its cash/UPI mode.
  for (const b of bills.filter(isRecoveryBill)) {
    const fromLine = String(b.items[0]?.itemName || '').match(/^Khata Recovery \((.*)\)$/)?.[1];
    const customer = b.bill.customerName || fromLine || '';
    plan.removeRecoveryBills.push({
      billNumber: b.bill.billNumber, date: toDateKey(b.bill.timestamp), customer,
      amount: b.bill.totalAmount, paymentMode: b.bill.paymentMode
    });
    archive.push(b);
    const pay = cust.find((t) => t.type === 'PAYMENT' && !t.paymentMode
      && t.customerName.trim().toLowerCase() === customer.trim().toLowerCase()
      && toPaise(t.amount) === toPaise(b.bill.totalAmount) && t.dateStr === toDateKey(b.bill.timestamp));
    if (pay && (b.bill.paymentMode === 'CASH' || b.bill.paymentMode === 'UPI')) pay.paymentMode = b.bill.paymentMode;
  }
  out = out.filter((b) => !isRecoveryBill(b));

  // 2. Old AI khata bills (CASH, no item names) matched to their 'ai-' udhaar entry.
  for (const b of out) {
    if (b.bill.paymentMode !== 'CASH' || !hasNoItemNames(b)) continue;
    const tx = cust.find((t) => String(t.id).startsWith('ai-') && !t.billNumber && t.type === 'UDHAAR'
      && toPaise(t.amount) === toPaise(b.bill.totalAmount) && Math.abs((Number(t.timestamp) || 0) - b.bill.timestamp) <= 120_000);
    if (!tx) continue;
    plan.aiCashBillsToKhata.push({ billNumber: b.bill.billNumber, date: toDateKey(b.bill.timestamp), customer: tx.customerName, amount: b.bill.totalAmount, txId: String(tx.id) });
    archive.push(JSON.parse(JSON.stringify(b)));
    const names = parseItemsSummary(tx.description, menu);
    b.bill = { ...b.bill, paymentMode: 'CUSTOMER_KHATA', cashReceived: null, changeGiven: null, customerName: tx.customerName };
    if (names && names.length === b.items.length) {
      b.items = b.items.map((it, i) => ({ ...it, itemId: names[i].item.id, itemName: names[i].item.name, quantity: Number(it.quantity) || names[i].qty }));
    }
    tx.billNumber = b.bill.billNumber;
  }

  // 3. Udhaar without a bill → sale bill on its date.
  const added: BillWithItems[] = [];
  for (const t of cust) {
    if (t.type !== 'UDHAAR' || t.billNumber) continue;
    const bill = buildDatedSaleBill({
      prefix: 'KHS', date: t.dateStr, timestamp: Number(t.timestamp) || undefined, amount: t.amount, description: t.description,
      paymentMode: 'CUSTOMER_KHATA', customerName: t.customerName, staffName: 'Admin', existingNumbers: numbers, menu
    });
    added.push(bill);
    t.billNumber = bill.bill.billNumber;
    plan.udhaarToSales.push({ txId: String(t.id), customer: t.customerName, date: t.dateStr, amount: t.amount, description: t.description, itemsMatched: bill.items[0]?.itemId !== 0 });
  }

  // 4. Staff food without a bill → sale bill (staff khata).
  for (const e of staff) {
    if (e.type !== 'FOOD' || e.billNumber) continue;
    const bill = buildDatedSaleBill({
      prefix: 'STF', date: e.dateStr, timestamp: Number(e.timestamp) || undefined, amount: e.amount, description: e.description,
      paymentMode: 'STAFF_KHATA', customerName: e.staffName, staffName: 'Admin', existingNumbers: numbers, menu
    });
    added.push(bill);
    e.billNumber = bill.bill.billNumber;
    plan.staffFoodToSales.push({ entryId: String(e.id), staff: e.staffName, date: e.dateStr, amount: e.amount, description: e.description, itemsMatched: bill.items[0]?.itemId !== 0 });
  }
  out = [...added, ...out].sort((a, b) => b.bill.timestamp - a.bill.timestamp);

  // Monthly sales totals, before vs after.
  const byMonth = new Map<string, { before: number; after: number }>();
  const addTo = (list: BillWithItems[], k: 'before' | 'after') => {
    for (const b of list) {
      const m = toDateKey(b.bill.timestamp).slice(0, 7);
      const cur = byMonth.get(m) ?? { before: 0, after: 0 };
      cur[k] += toPaise(b.bill.totalAmount);
      byMonth.set(m, cur);
    }
  };
  addTo(bills, 'before');
  addTo(out, 'after');
  plan.monthly = [...byMonth.entries()].sort(([a], [b]) => a.localeCompare(b))
    .map(([month, v]) => ({ month, before: fromPaise(v.before), after: fromPaise(v.after) }));
  plan.totals = {
    before: fromPaise(bills.reduce((s, b) => s + toPaise(b.bill.totalAmount), 0)),
    after: fromPaise(out.reduce((s, b) => s + toPaise(b.bill.totalAmount), 0))
  };
  plan.isEmpty = !plan.removeRecoveryBills.length && !plan.udhaarToSales.length && !plan.staffFoodToSales.length && !plan.aiCashBillsToKhata.length;
  return { bills: out, cust, staff, archive, plan };
}

/** What the conversion would change. Read-only. */
export function buildConversionPlan(): ConversionPlan {
  return compute().plan;
}

/**
 * Applies the conversion: all changes are written together, or none
 * (rolled back if a write fails). Switches to 'sale' mode.
 * The caller must have saved a backup and obtained Admin approval.
 */
export function applyConversion(): { ok: boolean; plan: ConversionPlan; error?: string } {
  const w = compute();
  const archive = readJson<unknown[]>(KEYS.KHATA_CONVERSION_ARCHIVE, []);
  const writes = new Map<string, string>([
    [KEYS.BILLS, JSON.stringify(w.bills)],
    [KEYS.CUSTOMER_KHATA, JSON.stringify(w.cust)],
    [KEYS.STAFF_KHATA, JSON.stringify(w.staff)],
    [KEYS.KHATA_CONVERSION_ARCHIVE, JSON.stringify([...(Array.isArray(archive) ? archive : []), { at: new Date().toISOString(), bills: w.archive, plan: { ...w.plan, monthly: undefined } }])],
    [KEYS.KHATA_REVENUE_MODE, 'sale']
  ]);
  const snapshot = new Map<string, string | null>();
  for (const k of writes.keys()) snapshot.set(k, kv.getItem(k));
  try {
    for (const [k, v] of writes) kv.setItem(k, v);
  } catch (e: any) {
    for (const [k, prev] of snapshot) {
      try {
        if (prev === null) kv.removeItem(k);
        else kv.setItem(k, prev);
      } catch {
        // logged below
      }
    }
    appendAudit('khata.conversion.failed', { details: { error: String(e?.message || e) } });
    return { ok: false, plan: w.plan, error: String(e?.message || e) };
  }
  cachedMode = 'sale';
  appendAudit('khata.conversion', {
    amount: fromPaise(toPaise(w.plan.totals.after) - toPaise(w.plan.totals.before)),
    details: {
      recoveryBillsRemoved: w.plan.removeRecoveryBills.length,
      udhaarToSales: w.plan.udhaarToSales.length,
      staffFoodToSales: w.plan.staffFoodToSales.length,
      aiCashBillsRelabelled: w.plan.aiCashBillsToKhata.length,
      salesBefore: w.plan.totals.before,
      salesAfter: w.plan.totals.after
    }
  });
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(new CustomEvent('mezbaan-bills-updated', { detail: w.bills }));
  }
  return { ok: true, plan: w.plan };
}
