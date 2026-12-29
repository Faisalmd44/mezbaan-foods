import { appendAudit } from '../audit/audit';
import { deleteBillRecord } from '../data/storage';
import { kv } from '../data/persistence';
import { KEYS } from '../data/keys';

export type CustomerTxType = 'UDHAAR' | 'PAYMENT';

export interface CustomerKhataTx {
  id: number;
  customerName: string;
  phone?: string;
  type: CustomerTxType;
  amount: number;
  description: string;
  dateStr: string;
  timestamp: number;
  /** Phase 4a: the sales bill this udhaar belongs to (khata sale counted as revenue). */
  billNumber?: string;
  /** Phase 4a: how a payment (JAMA) was received. */
  paymentMode?: 'CASH' | 'UPI';
  /** Phase 4b: this credit is a refund (no money received). */
  refundNumber?: string;
}

const CUST_KHATA_KEY = KEYS.CUSTOMER_KHATA;

/**
 * Older AI-assistant versions saved udhaar entries in a different shape:
 * { type: 'DEBIT', note, date, createdAt, id: 'ai-…' }. The Khata screen
 * treats any type other than 'UDHAAR' as a payment, so those entries
 * REDUCED the customer's balance. This maps them to the real shape.
 * All original fields are kept, so nothing is lost.
 */
export function normalizeCustomerKhataTx(raw: any): CustomerKhataTx {
  if (!raw || typeof raw !== 'object') return raw;
  const isLegacyAi = raw.type === 'DEBIT';
  if (!isLegacyAi && raw.dateStr !== undefined && raw.description !== undefined) return raw;
  const ts = Number(raw.timestamp ?? raw.createdAt) || 0;
  return {
    ...raw,
    type: isLegacyAi ? 'UDHAAR' : raw.type,
    customerName: String(raw.customerName ?? ''),
    amount: Number(raw.amount) || 0,
    description: raw.description ?? raw.note ?? '',
    dateStr: raw.dateStr ?? raw.date ?? (ts ? new Date(ts).toISOString().slice(0, 10) : ''),
    timestamp: ts
  };
}

export function loadCustomerKhata(): CustomerKhataTx[] {
  try {
    const raw = kv.getItem(CUST_KHATA_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.map(normalizeCustomerKhataTx) : [];
  } catch {
    return [];
  }
}

export function saveCustomerKhata(list: CustomerKhataTx[]): void {
  kv.setItem(CUST_KHATA_KEY, JSON.stringify(list));
}

export function getTodayStr(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function addCustomerKhataTx(
  customerName: string,
  type: CustomerTxType,
  amount: number,
  description: string,
  phone?: string,
  dateStr?: string,
  link: { billNumber?: string; paymentMode?: 'CASH' | 'UPI' } = {}
): CustomerKhataTx {
  const all = loadCustomerKhata();
  const tx: CustomerKhataTx = {
    id: Date.now() + Math.floor(Math.random() * 1000),
    customerName: customerName.trim(),
    phone: phone?.trim() || '',
    type,
    amount,
    description,
    dateStr: dateStr || getTodayStr(),
    timestamp: Date.now(),
    ...(link.billNumber ? { billNumber: link.billNumber } : {}),
    ...(link.paymentMode ? { paymentMode: link.paymentMode } : {})
  };
  all.unshift(tx);
  saveCustomerKhata(all);
  appendAudit(type === 'UDHAAR' ? 'khata.customer.udhaar' : 'khata.customer.payment', { target: tx.customerName, amount, details: { id: tx.id, date: tx.dateStr } });
  return tx;
}

export function deleteCustomerKhataTx(id: number): void {
  const all = loadCustomerKhata();
  const removed = all.find((t) => t.id === id);
  saveCustomerKhata(all.filter((t) => t.id !== id));
  if (removed) appendAudit('khata.customer.delete', { target: removed.customerName, amount: removed.amount, details: { id, type: removed.type, date: removed.dateStr, billNumber: removed.billNumber } });
  // Deleting an udhaar entry that was a sale also removes that sale.
  if (removed?.billNumber) deleteBillRecord(removed.billNumber);
}

export function clearCustomerAccount(customerName: string): void {
  const key = customerName.trim().toLowerCase();
  const all = loadCustomerKhata();
  const removed = all.filter((t) => t.customerName.trim().toLowerCase() === key);
  saveCustomerKhata(all.filter((t) => t.customerName.trim().toLowerCase() !== key));
  if (removed.length) {
    const balance = removed.reduce((s, t) => s + (t.type === 'UDHAAR' ? t.amount : -t.amount), 0);
    appendAudit('khata.customer.clear', { target: customerName.trim(), amount: balance, details: { entries: removed.length } });
  }
}
