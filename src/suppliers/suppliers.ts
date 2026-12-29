// Phase 4d: suppliers and payables (approved rules).
//
// - Supplier: name, phone, note, optional opening balance (what you already owe).
// - Each daily purchase row can say how it was paid: CASH (default), UPI or
//   CREDIT. Credit rows add to the supplier's balance. A catalog item's usual
//   supplier is the last supplier chosen for it.
// - Paying a supplier (amount, date, CASH/UPI) reduces the balance.
// - Balance = opening + credit purchases − payments. Profit is NOT affected:
//   food cost still comes only from recipes.
// - Cash purchases and cash supplier payments are cash out at daily closing.
// - Admin and cashier can add suppliers / payments; edit or delete = Admin PIN (checked by the screen).
import { readJson, writeJson } from '../data/persistence';
import { KEYS } from '../data/keys';
import { appendAudit } from '../audit/audit';
import { getSessionActor } from '../auth/session';
import { fromPaise, toPaise } from '../finance/money';
import { toDateKey } from '../finance/profit';
import {
  loadPurchaseCatalog, loadPurchaseLedger, savePurchaseCatalog, savePurchaseLedger,
  type DailyPurchaseLedger, type PurchasePaidBy
} from '../utils/dailyPurchase';

export interface Supplier {
  id: string;
  name: string;
  phone: string;
  note: string;
  openingBalance: number;
  isActive: boolean;
  createdAt: number;
}

export interface SupplierPayment {
  id: string;
  supplierId: string;
  dateKey: string;
  amount: number;
  method: 'CASH' | 'UPI';
  note: string;
  byName: string;
  createdAt: number;
}

export function loadSuppliers(): Supplier[] {
  const l = readJson<unknown>(KEYS.SUPPLIERS, []);
  return Array.isArray(l) ? (l as Supplier[]) : [];
}

export function loadSupplierPayments(): SupplierPayment[] {
  const l = readJson<unknown>(KEYS.SUPPLIER_PAYMENTS, []);
  return Array.isArray(l) ? (l as SupplierPayment[]) : [];
}

type Result<T> = { ok: true; value: T } | { ok: false; error: string };

// ---------- suppliers ----------

export function validateSupplier(input: { name: string; openingBalance?: number }, others: Supplier[]): string | null {
  const name = input.name.trim();
  if (!name) return 'Write the supplier name';
  if (others.some((s) => s.name.trim().toLowerCase() === name.toLowerCase())) return 'A supplier with this name already exists';
  const ob = Number(input.openingBalance ?? 0);
  if (!Number.isFinite(ob) || ob < 0) return 'Opening balance must be ₹0 or more';
  return null;
}

export function addSupplier(input: { name: string; phone?: string; note?: string; openingBalance?: number }): Result<Supplier> {
  const all = loadSuppliers();
  const err = validateSupplier(input, all);
  if (err) return { ok: false, error: err };
  const s: Supplier = {
    id: `sup_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
    name: input.name.trim(),
    phone: (input.phone ?? '').trim(),
    note: (input.note ?? '').trim(),
    openingBalance: fromPaise(toPaise(input.openingBalance ?? 0)),
    isActive: true,
    createdAt: Date.now()
  };
  writeJson(KEYS.SUPPLIERS, [...all, s]);
  appendAudit('supplier.add', { target: s.name, amount: s.openingBalance || undefined, details: { id: s.id } });
  return { ok: true, value: s };
}

/** Admin only. */
export function updateSupplier(id: string, input: { name: string; phone?: string; note?: string; openingBalance?: number }): Result<Supplier> {
  const all = loadSuppliers();
  const i = all.findIndex((s) => s.id === id);
  if (i < 0) return { ok: false, error: 'Supplier not found' };
  const err = validateSupplier(input, all.filter((s) => s.id !== id));
  if (err) return { ok: false, error: err };
  const before = all[i];
  const updated: Supplier = {
    ...before,
    name: input.name.trim(),
    phone: (input.phone ?? '').trim(),
    note: (input.note ?? '').trim(),
    openingBalance: fromPaise(toPaise(input.openingBalance ?? 0))
  };
  all[i] = updated;
  writeJson(KEYS.SUPPLIERS, all);
  appendAudit('supplier.edit', { target: updated.name, details: { id, from: { name: before.name, openingBalance: before.openingBalance }, to: { name: updated.name, openingBalance: updated.openingBalance } } });
  return { ok: true, value: updated };
}

/**
 * Admin only. A supplier with purchases or payments is made inactive (kept,
 * so history and balances stay right); one with no history is deleted.
 */
export function removeSupplier(id: string): { removed: 'deleted' | 'deactivated' } | null {
  const all = loadSuppliers();
  const s = all.find((x) => x.id === id);
  if (!s) return null;
  const used = loadSupplierPayments().some((p) => p.supplierId === id)
    || Object.values(loadPurchaseLedger()).some((day) => Object.values(day || {}).some((e) => e?.supplierId === id))
    || toPaise(s.openingBalance) > 0;
  if (used) {
    writeJson(KEYS.SUPPLIERS, all.map((x) => (x.id === id ? { ...x, isActive: false } : x)));
    appendAudit('supplier.deactivate', { target: s.name, details: { id } });
    return { removed: 'deactivated' };
  }
  writeJson(KEYS.SUPPLIERS, all.filter((x) => x.id !== id));
  const catalog = loadPurchaseCatalog();
  if (catalog.some((c) => c.supplierId === id)) savePurchaseCatalog(catalog.map((c) => (c.supplierId === id ? { ...c, supplierId: undefined } : c)));
  appendAudit('supplier.delete', { target: s.name, details: { id } });
  return { removed: 'deleted' };
}

// ---------- purchase rows ----------

export interface CreditPurchase {
  dateKey: string;
  itemId: string;
  itemName: string;
  qty: number;
  rate: number;
  amount: number;
  supplierId?: string;
}

/** Every credit purchase row in the ledger. */
export function creditPurchases(ledger: DailyPurchaseLedger = loadPurchaseLedger()): CreditPurchase[] {
  const names = new Map(loadPurchaseCatalog().map((c) => [c.id, c.name]));
  const out: CreditPurchase[] = [];
  for (const [dateKey, day] of Object.entries(ledger || {})) {
    for (const e of Object.values(day || {})) {
      if (!e || e.paidBy !== 'CREDIT') continue;
      const amount = fromPaise(Math.round((Number(e.qty) || 0) * toPaise(e.rate)));
      if (amount <= 0) continue;
      out.push({ dateKey, itemId: e.itemId, itemName: names.get(e.itemId) ?? e.itemId, qty: Number(e.qty) || 0, rate: Number(e.rate) || 0, amount, supplierId: e.supplierId });
    }
  }
  return out.sort((a, b) => b.dateKey.localeCompare(a.dateKey));
}

/**
 * Sets how one day's purchase row was paid, and its supplier. Choosing a
 * supplier also makes it that item's usual supplier.
 */
export function setPurchasePayment(dateKey: string, itemId: string, paidBy: PurchasePaidBy, supplierId?: string): void {
  const ledger = loadPurchaseLedger();
  const day = { ...(ledger[dateKey] || {}) };
  const catalog = loadPurchaseCatalog();
  const item = catalog.find((c) => c.id === itemId);
  const existing = day[itemId] ?? { itemId, qty: 0, rate: item?.defaultRate ?? 0 };
  const sid = supplierId ?? existing.supplierId ?? item?.supplierId;
  day[itemId] = { ...existing, paidBy, ...(sid ? { supplierId: sid } : {}) };
  savePurchaseLedger({ ...ledger, [dateKey]: day });
  if (supplierId && item && item.supplierId !== supplierId) {
    savePurchaseCatalog(catalog.map((c) => (c.id === itemId ? { ...c, supplierId } : c)));
  }
  const supplier = sid ? loadSuppliers().find((s) => s.id === sid)?.name : undefined;
  appendAudit('purchase.payment', { target: dateKey, details: { itemId, paidBy, supplier } });
}

/** Cash paid for purchases on a day (rows marked Cash, or not marked). */
export function cashPurchasesOn(dateKey: string, ledger: DailyPurchaseLedger = loadPurchaseLedger()): number {
  let p = 0;
  for (const e of Object.values(ledger[dateKey] || {})) {
    if (!e || (e.paidBy && e.paidBy !== 'CASH')) continue;
    p += Math.round((Number(e.qty) || 0) * toPaise(e.rate));
  }
  return fromPaise(p);
}

// ---------- payments ----------

export function validatePayment(input: { supplierId: string; dateKey: string; amount: number; method: string }, today = toDateKey(Date.now())): string | null {
  if (!loadSuppliers().some((s) => s.id === input.supplierId)) return 'Choose a supplier';
  if (!(toPaise(input.amount) > 0)) return 'Amount must be more than ₹0';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.dateKey)) return 'Choose a date';
  if (input.dateKey > today) return 'The date cannot be in the future';
  if (input.method !== 'CASH' && input.method !== 'UPI') return 'Choose Cash or UPI';
  return null;
}

export function addSupplierPayment(input: { supplierId: string; dateKey: string; amount: number; method: 'CASH' | 'UPI'; note?: string }): Result<SupplierPayment> {
  const err = validatePayment(input);
  if (err) return { ok: false, error: err };
  const actor = getSessionActor();
  const p: SupplierPayment = {
    id: `spay_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
    supplierId: input.supplierId,
    dateKey: input.dateKey,
    amount: fromPaise(toPaise(input.amount)),
    method: input.method,
    note: (input.note ?? '').trim(),
    byName: actor ? actor.name : 'Admin',
    createdAt: Date.now()
  };
  writeJson(KEYS.SUPPLIER_PAYMENTS, [p, ...loadSupplierPayments()]);
  const name = loadSuppliers().find((s) => s.id === p.supplierId)?.name;
  appendAudit('supplier.payment', { target: name, amount: p.amount, details: { id: p.id, date: p.dateKey, method: p.method } });
  return { ok: true, value: p };
}

/** Admin only. */
export function updateSupplierPayment(id: string, input: { supplierId: string; dateKey: string; amount: number; method: 'CASH' | 'UPI'; note?: string }): Result<SupplierPayment> {
  const err = validatePayment(input);
  if (err) return { ok: false, error: err };
  const all = loadSupplierPayments();
  const i = all.findIndex((p) => p.id === id);
  if (i < 0) return { ok: false, error: 'Payment not found' };
  const before = all[i];
  const updated: SupplierPayment = { ...before, supplierId: input.supplierId, dateKey: input.dateKey, amount: fromPaise(toPaise(input.amount)), method: input.method, note: (input.note ?? '').trim() };
  all[i] = updated;
  writeJson(KEYS.SUPPLIER_PAYMENTS, all);
  appendAudit('supplier.payment.edit', { amount: updated.amount, details: { id, from: { amount: before.amount, date: before.dateKey, method: before.method }, to: { amount: updated.amount, date: updated.dateKey, method: updated.method } } });
  return { ok: true, value: updated };
}

/** Admin only. */
export function deleteSupplierPayment(id: string): boolean {
  const all = loadSupplierPayments();
  const p = all.find((x) => x.id === id);
  if (!p) return false;
  writeJson(KEYS.SUPPLIER_PAYMENTS, all.filter((x) => x.id !== id));
  appendAudit('supplier.payment.delete', { amount: p.amount, details: { id, supplierId: p.supplierId, date: p.dateKey } });
  return true;
}

export function cashSupplierPaymentsOn(dateKey: string, all = loadSupplierPayments()): number {
  return fromPaise(all.filter((p) => p.method === 'CASH' && p.dateKey === dateKey).reduce((s, p) => s + toPaise(p.amount), 0));
}

// ---------- balances ----------

export interface SupplierBalance {
  supplier: Supplier;
  opening: number;
  credit: number;
  paid: number;
  /** What you owe now (negative = you paid in advance). */
  balance: number;
}

export function supplierBalances(): { rows: SupplierBalance[]; totalOwed: number; unassignedCredit: number } {
  const credits = creditPurchases();
  const payments = loadSupplierPayments();
  const rows = loadSuppliers().map((s) => {
    const credit = credits.filter((c) => c.supplierId === s.id).reduce((x, c) => x + toPaise(c.amount), 0);
    const paid = payments.filter((p) => p.supplierId === s.id).reduce((x, p) => x + toPaise(p.amount), 0);
    const opening = toPaise(s.openingBalance);
    return { supplier: s, opening: fromPaise(opening), credit: fromPaise(credit), paid: fromPaise(paid), balance: fromPaise(opening + credit - paid) };
  });
  const totalOwed = fromPaise(rows.reduce((x, r) => x + Math.max(0, toPaise(r.balance)), 0));
  const known = new Set(loadSuppliers().map((s) => s.id));
  const unassignedCredit = fromPaise(credits.filter((c) => !c.supplierId || !known.has(c.supplierId)).reduce((x, c) => x + toPaise(c.amount), 0));
  return { rows, totalOwed, unassignedCredit };
}
