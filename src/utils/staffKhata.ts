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
  dateStr?: string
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
    timestamp: Date.now()
  };
  all.unshift(entry);
  saveStaffKhata(all);
  return entry;
}

export function deleteStaffKhataEntry(entryId: number): void {
  const all = loadStaffKhata().filter((e) => e.id !== entryId);
  saveStaffKhata(all);
}

export function clearStaffMonthKhata(staffId: number, monthPrefix: string): void {
  const remaining = loadStaffKhata().filter(
    (e) => !(e.staffId === staffId && e.dateStr.startsWith(monthPrefix))
  );
  saveStaffKhata(remaining);
}
