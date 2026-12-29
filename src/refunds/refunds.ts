// Phase 4b: refunds — separate entries linked to the original bill (approved rules).
//
// - Full or partial (by amount), never more than what is left to refund.
// - Dated when made; reduce revenue on that day. The bill itself is never edited.
// - Food is not put back into stock and recipe cost is not reversed.
// - Money goes back the way the bill was paid: CASH / UPI / OTHER, or as a
//   credit on the customer's khata (CUSTOMER_KHATA) or staff khata (STAFF_KHATA).
import type { BillWithItems, PaymentMode } from '../types';
import { kv, readJson } from '../data/persistence';
import { KEYS } from '../data/keys';
import { getBills } from '../data/storage';
import { appendAudit } from '../audit/audit';
import { getSessionActor } from '../auth/session';
import { fromPaise, toPaise } from '../finance/money';
import { toDateKey } from '../finance/profit';
import { loadCustomerKhata, type CustomerKhataTx } from '../utils/customerKhata';
import { loadStaffKhata, type StaffKhataEntry } from '../utils/staffKhata';
import { formatDateForBillId } from '../utils/format';

export type RefundMethod = 'CASH' | 'UPI' | 'OTHER' | 'KHATA_CREDIT' | 'STAFF_KHATA_CREDIT';

export interface Refund {
  refundNumber: string; // RF-YYYYMMDD-0001
  billNumber: string;
  timestamp: number;
  dateKey: string;
  amount: number;
  /** GST part of the refund (same share as on the bill). */
  tax: number;
  method: RefundMethod;
  reason: string;
  /** Who made the refund (signed-in person). */
  byStaffId: number | null;
  byName: string;
  /** Customer / staff name the money went back to. */
  party?: string;
}

export function loadRefunds(): Refund[] {
  const list = readJson<unknown>(KEYS.REFUNDS, []);
  return Array.isArray(list) ? (list as Refund[]) : [];
}

export function refundsForBill(billNumber: string, all = loadRefunds()): Refund[] {
  return all.filter((r) => r.billNumber === billNumber);
}

export function refundedAmount(billNumber: string, all = loadRefunds()): number {
  return fromPaise(refundsForBill(billNumber, all).reduce((s, r) => s + toPaise(r.amount), 0));
}

export function refundableAmount(bill: BillWithItems, all = loadRefunds()): number {
  return Math.max(0, fromPaise(toPaise(bill.bill.totalAmount) - toPaise(refundedAmount(bill.bill.billNumber, all))));
}

export function refundMethodFor(mode: PaymentMode): RefundMethod {
  if (mode === 'CUSTOMER_KHATA') return 'KHATA_CREDIT';
  if (mode === 'STAFF_KHATA') return 'STAFF_KHATA_CREDIT';
  if (mode === 'UPI') return 'UPI';
  if (mode === 'CASH') return 'CASH';
  return 'OTHER';
}

export const METHOD_LABEL: Record<RefundMethod, string> = {
  CASH: 'Cash back',
  UPI: 'UPI back',
  OTHER: 'Card / other back',
  KHATA_CREDIT: "Credit on customer's khata",
  STAFF_KHATA_CREDIT: "Credit on staff khata (less deducted from salary)"
};

export function findBill(billNumber: string): BillWithItems | undefined {
  return getBills().find((b) => b.bill.billNumber === billNumber);
}

export type RefundResult = { ok: true; refund: Refund } | { ok: false; error: string };

/**
 * Records a refund. Permission / Admin PIN is checked by the caller
 * (authController.requirePermission('refund')). All writes happen together or not at all.
 */
export function createRefund(input: { billNumber: string; amount: number; reason: string; now?: number }): RefundResult {
  const bill = findBill(input.billNumber);
  if (!bill) return { ok: false, error: 'Bill not found' };
  const reason = input.reason.trim();
  if (!reason) return { ok: false, error: 'Please write a reason for the refund' };
  const amountP = toPaise(input.amount);
  if (!(amountP > 0)) return { ok: false, error: 'Refund amount must be more than ₹0' };
  const all = loadRefunds();
  const leftP = toPaise(refundableAmount(bill, all));
  if (amountP > leftP) return { ok: false, error: `Only ₹${fromPaise(leftP).toFixed(2)} is left to refund on this bill` };

  const ts = input.now ?? Date.now();
  const dateKey = toDateKey(ts);
  const ymd = formatDateForBillId(new Date(ts));
  const todays = all.filter((r) => r.refundNumber.startsWith(`RF-${ymd}-`)).length;
  const actor = getSessionActor();
  const method = refundMethodFor(bill.bill.paymentMode);
  const refund: Refund = {
    refundNumber: `RF-${ymd}-${String(todays + 1).padStart(4, '0')}`,
    billNumber: bill.bill.billNumber,
    timestamp: ts,
    dateKey,
    amount: fromPaise(amountP),
    tax: toPaise(bill.bill.totalAmount) > 0 ? fromPaise(Math.round((amountP * toPaise(bill.bill.taxAmount)) / toPaise(bill.bill.totalAmount))) : 0,
    method,
    reason,
    byStaffId: actor ? actor.id : null,
    byName: actor ? actor.name : 'Admin',
    party: bill.bill.customerName
  };

  const writes = new Map<string, string>([[KEYS.REFUNDS, JSON.stringify([refund, ...all])]]);

  if (method === 'KHATA_CREDIT') {
    const cust = loadCustomerKhata();
    const linked = cust.find((t) => t.billNumber === bill.bill.billNumber);
    const credit: CustomerKhataTx = {
      id: ts + Math.floor(Math.random() * 1000),
      customerName: linked?.customerName || bill.bill.customerName || 'Customer',
      phone: linked?.phone || '',
      type: 'PAYMENT', // reduces what they owe; no cash received (no paymentMode)
      amount: refund.amount,
      description: `Refund ${refund.refundNumber} on ${bill.bill.billNumber}: ${reason}`,
      dateStr: dateKey,
      timestamp: ts,
      refundNumber: refund.refundNumber
    };
    writes.set(KEYS.CUSTOMER_KHATA, JSON.stringify([credit, ...cust]));
  } else if (method === 'STAFF_KHATA_CREDIT') {
    const staff = loadStaffKhata();
    const linked = staff.find((e) => e.billNumber === bill.bill.billNumber);
    if (!linked) return { ok: false, error: 'The staff khata entry for this bill was not found' };
    const credit: StaffKhataEntry = {
      id: ts + Math.floor(Math.random() * 1000),
      staffId: linked.staffId,
      staffName: linked.staffName,
      type: 'FOOD',
      amount: -refund.amount, // negative food = less deducted from salary
      description: `Refund ${refund.refundNumber} on ${bill.bill.billNumber}: ${reason}`,
      dateStr: dateKey,
      timestamp: ts,
      refundNumber: refund.refundNumber
    };
    writes.set(KEYS.STAFF_KHATA, JSON.stringify([credit, ...staff]));
  }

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
        // ignore
      }
    }
    return { ok: false, error: `Could not save the refund: ${e?.message || e}` };
  }

  appendAudit('refund.create', {
    target: bill.bill.billNumber,
    amount: refund.amount,
    details: { refundNumber: refund.refundNumber, method, reason, billTotal: bill.bill.totalAmount, party: refund.party }
  });
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(new CustomEvent('mezbaan-bills-updated', { detail: getBills() }));
  }
  return { ok: true, refund };
}

/** Refund totals for a period (used by daily closing). */
export function refundTotalsFor(refunds: Refund[], includes: (dateKey: string) => boolean) {
  let total = 0;
  let tax = 0;
  let cash = 0;
  for (const r of refunds) {
    if (!includes(r.dateKey)) continue;
    total += toPaise(r.amount);
    tax += toPaise(r.tax ?? 0);
    if (r.method === 'CASH') cash += toPaise(r.amount);
  }
  return { total: fromPaise(total), tax: fromPaise(tax), cash: fromPaise(cash) };
}
