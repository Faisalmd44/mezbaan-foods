import { appendAudit } from '../audit/audit';
// Salary payments and attendance (moved out of StaffScreen; same keys and shapes).
import { readJson, writeJson } from './persistence';
import { KEYS } from './keys';
import type { SalaryPaymentRecord } from '../finance/profit';

export type { SalaryPaymentRecord };

export type AttendanceStatus = 'PRESENT' | 'HALF_DAY' | 'ABSENT';
/** date (YYYY-MM-DD) → staffId → status */
export type AttendanceMap = Record<string, Record<number, AttendanceStatus>>;

export function loadSalaryPayments(): SalaryPaymentRecord[] {
  const list = readJson<unknown>(KEYS.SALARY_PAYMENTS, []);
  return Array.isArray(list) ? (list as SalaryPaymentRecord[]) : [];
}

export function saveSalaryPayments(list: SalaryPaymentRecord[]): void {
  const before = loadSalaryPayments();
  writeJson(KEYS.SALARY_PAYMENTS, list);
  const key = (p: SalaryPaymentRecord) => `${p.id ?? ''}|${p.staffId}|${p.month}|${p.netPaid}`;
  const was = new Set(before.map(key));
  const now = new Set(list.map(key));
  for (const p of list) if (!was.has(key(p))) appendAudit('salary.paid', { target: String(p.staffId), amount: p.netPaid, details: { month: p.month, paidDate: p.paidDate } });
  for (const p of before) if (!now.has(key(p))) appendAudit('salary.undo', { target: String(p.staffId), amount: p.netPaid, details: { month: p.month } });
}

export function loadAttendance(): AttendanceMap {
  const map = readJson<unknown>(KEYS.ATTENDANCE, {});
  return map && typeof map === 'object' && !Array.isArray(map) ? (map as AttendanceMap) : {};
}

export function saveAttendance(data: AttendanceMap): void {
  const before = loadAttendance();
  writeJson(KEYS.ATTENDANCE, data);
  const changes: { date: string; staffId: string; from: string | null; to: string | null }[] = [];
  for (const date of new Set([...Object.keys(before), ...Object.keys(data)])) {
    const a = (before[date] || {}) as Record<string, string>;
    const b = (data[date] || {}) as Record<string, string>;
    for (const id of new Set([...Object.keys(a), ...Object.keys(b)])) {
      if (a[id] !== b[id]) changes.push({ date, staffId: id, from: a[id] ?? null, to: b[id] ?? null });
    }
  }
  if (changes.length) appendAudit('attendance.mark', { details: { changes: changes.slice(0, 20), total: changes.length } });
}
