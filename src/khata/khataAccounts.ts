/**
 * Customer khata accounts for the Khata screen (Phase 6d). Moved out of
 * SalesScreen so it is tested. Same rules as before:
 * - entries are grouped by customer name, ignoring case and spaces,
 * - balance = udhaar − everything else (payments, refund credits),
 * - the total due adds only positive balances.
 */
import type { CustomerKhataTx } from '../utils/customerKhata';
import { formatPrice } from '../utils/format';
import { fromPaise, toPaise } from '../finance/money';

export interface KhataAccount {
  key: string;
  displayName: string;
  phone: string;
  totalUdhaar: number;
  totalPaid: number;
  balance: number;
  /** Newest first (by date, then time entered). */
  txs: CustomerKhataTx[];
  /** Date of the newest entry, YYYY-MM-DD. */
  lastDate: string;
}

export type KhataFilter = 'ALL' | 'DUE' | 'SETTLED';

const newestFirst = (a: CustomerKhataTx, b: CustomerKhataTx) =>
  String(b.dateStr).localeCompare(String(a.dateStr)) || (Number(b.timestamp) || 0) - (Number(a.timestamp) || 0);

export function groupAccounts(txs: CustomerKhataTx[]): KhataAccount[] {
  const grouped = new Map<string, { displayName: string; phone: string; udhaarP: number; paidP: number; txs: CustomerKhataTx[] }>();
  for (const tx of txs) {
    if (!tx || typeof tx.customerName !== 'string' || !tx.customerName.trim()) continue;
    const key = tx.customerName.trim().toLowerCase();
    const row = grouped.get(key) ?? { displayName: tx.customerName.trim(), phone: tx.phone || '', udhaarP: 0, paidP: 0, txs: [] };
    if (tx.phone && !row.phone) row.phone = tx.phone;
    row.txs.push(tx);
    if (tx.type === 'UDHAAR') row.udhaarP += toPaise(tx.amount);
    else row.paidP += toPaise(tx.amount);
    grouped.set(key, row);
  }
  return [...grouped.entries()].map(([key, r]) => {
    const sorted = [...r.txs].sort(newestFirst);
    return {
      key,
      // The name as first written (oldest entry), so a later "rahul" does not rename "Rahul".
      displayName: String(sorted[sorted.length - 1]?.customerName ?? r.displayName).trim(),
      phone: r.phone,
      totalUdhaar: fromPaise(r.udhaarP),
      totalPaid: fromPaise(r.paidP),
      balance: fromPaise(r.udhaarP - r.paidP),
      txs: sorted,
      lastDate: String(sorted[0]?.dateStr ?? ''),
    };
  });
}

/** Search (name or phone) + due filter, biggest balance first (as before). */
export function visibleAccounts(accounts: KhataAccount[], query: string, filter: KhataFilter): KhataAccount[] {
  const q = query.trim().toLowerCase();
  return accounts
    .filter((c) => !q || c.displayName.toLowerCase().includes(q) || c.phone.includes(query.trim()))
    .filter((c) => filter === 'ALL' || (filter === 'DUE' ? c.balance > 0 : c.balance <= 0))
    .sort((a, b) => b.balance - a.balance || a.displayName.localeCompare(b.displayName));
}

export function khataTotals(accounts: KhataAccount[]): { due: number; customersDue: number; settled: number } {
  let dueP = 0;
  let customersDue = 0;
  for (const a of accounts) {
    if (a.balance > 0) {
      dueP += toPaise(a.balance);
      customersDue += 1;
    }
  }
  return { due: fromPaise(dueP), customersDue, settled: accounts.length - customersDue };
}

/** WhatsApp text for a customer's balance (same wording as before). */
export function whatsAppMessage(cust: Pick<KhataAccount, 'displayName' | 'totalUdhaar' | 'totalPaid' | 'balance' | 'txs'>): string {
  const recentLines = cust.txs
    .slice(0, 10)
    .map((t) => {
      const dt = t.dateStr || '';
      const label = t.type === 'UDHAAR' ? 'Balance' : 'Paid';
      const desc = (t.description || '').trim();
      return `• ${dt ? dt + ' - ' : ''}${label}: ₹${formatPrice(t.amount)}${desc ? ' (' + desc + ')' : ''}`;
    })
    .join('\n');

  return [
    `*MEZBAAN — Account Balance*`,
    `Customer: *${cust.displayName}*`,
    `Total Amount: ₹${formatPrice(cust.totalUdhaar)}`,
    `Total Paid: ₹${formatPrice(cust.totalPaid)}`,
    `*Balance Due: ₹${formatPrice(cust.balance)}*`,
    recentLines ? `\n*Recent Entries:*\n${recentLines}` : '',
    `\nThank you! — Mezbaan`,
  ]
    .filter(Boolean)
    .join('\n');
}

/** wa.me link: 10-digit numbers get the 91 country code; otherwise the share picker opens. */
export function whatsAppUrl(phone: string | undefined, message: string): string {
  const digits = (phone || '').replace(/\D/g, '');
  const phoneParam = digits.length === 10 ? `91${digits}` : digits.length > 10 ? digits : '';
  return phoneParam ? `https://wa.me/${phoneParam}?text=${encodeURIComponent(message)}` : `https://wa.me/?text=${encodeURIComponent(message)}`;
}

export interface EntryInput {
  name: string;
  amountText: string;
  dateStr: string;
  today: string;
}

/** Why an entry cannot be saved, or null. (Before, the Save button silently did nothing.) */
export function entryError(input: EntryInput): string | null {
  if (!input.name.trim()) return 'Enter the customer name.';
  const amt = parseFloat(input.amountText);
  if (!Number.isFinite(amt) || amt <= 0) return 'Enter an amount above ₹0.';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.dateStr)) return 'Pick a date.';
  if (input.dateStr > input.today) return 'The date cannot be in the future.';
  return null;
}
