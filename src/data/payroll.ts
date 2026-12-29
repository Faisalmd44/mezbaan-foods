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
  writeJson(KEYS.SALARY_PAYMENTS, list);
}

export function loadAttendance(): AttendanceMap {
  const map = readJson<unknown>(KEYS.ATTENDANCE, {});
  return map && typeof map === 'object' && !Array.isArray(map) ? (map as AttendanceMap) : {};
}

export function saveAttendance(data: AttendanceMap): void {
  writeJson(KEYS.ATTENDANCE, data);
}
