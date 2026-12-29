import { appendAudit } from '../audit/audit';
import { deleteBillRecord } from '../data/storage';
import { kv } from '../data/persistence';
import { KEYS } from '../data/keys';

export type KhataEntryType = 'FOOD' | 'ADVANCE';

export interface StaffKhataEntry {
  id: number;
  staffId: number;
  staffName: string;
  type: KhataEntryType;
  amount: number;
  description: string;
  dateStr: string; // YYYY-MM-DD
  timestamp: number;
  /** Phase 4a: the sales bill for staff food (counted as revenue). */
  billNumber?: string;
  /** Phase 4b: a refund credit (amount is negative). */
  refundNumber?: string;
}

const KHATA_STORAGE_KEY = KEYS.STAFF_KHATA;

export function loadStaffKhata(): StaffKhataEntry[] {
  try {
    const raw = kv.getItem(KHATA_STORAGE_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

export function saveStaffKhata(entries: StaffKhataEntry[]): void {
  kv.setItem(KHATA_STORAGE_KEY, JSON.stringify(entries));
}

export function getTodayDateStr(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function addStaffKhataEntry(
  staffId: number,
  staffName: string,
  type: KhataEntryType,
  amount: number,
  description: string,
  dateStr?: string,
  link: { billNumber?: string } = {}
): StaffKhataEntry {
  const all = loadStaffKhata();
  const entry: StaffKhataEntry = {
    id: Date.now() + Math.floor(Math.random() * 1000),
    staffId,
    staffName,
    type,
    amount,
    description,
    dateStr: dateStr || getTodayDateStr(),
    timestamp: Date.now(),
    ...(link.billNumber ? { billNumber: link.billNumber } : {})
  };
  all.unshift(entry);
  saveStaffKhata(all);
  appendAudit(type === 'FOOD' ? 'khata.staff.food' : 'khata.staff.advance', { target: staffName, amount, details: { id: entry.id, staffId, date: entry.dateStr } });
  return entry;
}

export function deleteStaffKhataEntry(entryId: number): void {
  const before = loadStaffKhata();
  const removed = before.find((e) => e.id === entryId);
  saveStaffKhata(before.filter((e) => e.id !== entryId));
  if (removed) appendAudit('khata.staff.delete', { target: removed.staffName, amount: removed.amount, details: { id: entryId, type: removed.type, date: removed.dateStr, billNumber: removed.billNumber } });
  if (removed?.billNumber) deleteBillRecord(removed.billNumber);
}

export function clearStaffMonthKhata(staffId: number, monthPrefix: string): void {
  const all = loadStaffKhata();
  const removed = all.filter((e) => e.staffId === staffId && e.dateStr.startsWith(monthPrefix));
  saveStaffKhata(all.filter((e) => !(e.staffId === staffId && e.dateStr.startsWith(monthPrefix))));
  if (removed.length) {
    appendAudit('khata.staff.clearMonth', {
      target: removed[0].staffName,
      amount: removed.reduce((s, e) => s + e.amount, 0),
      details: { staffId, month: monthPrefix, entries: removed.length }
    });
  }
}
