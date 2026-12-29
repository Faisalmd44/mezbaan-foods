/**
 * Staff screen data (Phase 6f). Moved out of StaffScreen so the salary and
 * attendance rules are tested. Same rules as before:
 * - eligible days start at the joining date,
 * - worked days = Present + ½ × Half day when any attendance is marked in
 *   the month, otherwise all eligible days,
 * - earned = round(monthly salary ÷ days in month × worked days),
 * - net payable = earned − food − advances (never below 0).
 */
import type { Staff, StaffRole } from '../types';
import type { AttendanceMap, AttendanceStatus } from '../data/payroll';
import type { StaffKhataEntry } from '../utils/staffKhata';
import { fromPaise, toPaise } from '../finance/money';

export const ROLE_OPTIONS: { value: StaffRole; label: string; tone: 'info' | 'brand' | 'warning' | 'success' | 'neutral' }[] = [
  { value: 'CASHIER', label: 'Cashier', tone: 'info' },
  { value: 'FOOD_MAKER', label: 'Food Maker', tone: 'brand' },
  { value: 'KITCHEN_HELPER', label: 'Kitchen Helper', tone: 'warning' },
  { value: 'WORKER', label: 'Worker', tone: 'success' },
  { value: 'ADMIN', label: 'Admin', tone: 'neutral' },
];

export function roleMeta(role: StaffRole) {
  return ROLE_OPTIONS.find((r) => r.value === role) ?? ROLE_OPTIONS[0];
}

export function getRoleLabel(role: StaffRole): string {
  return ROLE_OPTIONS.find((r) => r.value === role)?.label || role;
}

export interface AttendanceCounts {
  present: number;
  halfDay: number;
  absent: number;
}

export function dayCounts(day: Record<number, AttendanceStatus> | undefined): AttendanceCounts {
  const v = Object.values(day ?? {});
  return { present: v.filter((s) => s === 'PRESENT').length, halfDay: v.filter((s) => s === 'HALF_DAY').length, absent: v.filter((s) => s === 'ABSENT').length };
}

export function monthAttendance(attendance: AttendanceMap, staffIds: number[], monthPrefix: string): Record<number, AttendanceCounts> {
  const stats: Record<number, AttendanceCounts> = {};
  for (const id of staffIds) stats[id] = { present: 0, halfDay: 0, absent: 0 };
  for (const [dateKey, day] of Object.entries(attendance)) {
    if (!dateKey.startsWith(monthPrefix) || !day) continue;
    for (const [idStr, status] of Object.entries(day)) {
      const id = Number(idStr);
      const row = (stats[id] ??= { present: 0, halfDay: 0, absent: 0 });
      if (status === 'PRESENT') row.present += 1;
      else if (status === 'HALF_DAY') row.halfDay += 1;
      else if (status === 'ABSENT') row.absent += 1;
    }
  }
  return stats;
}

/** Tapping the same status again clears it (as before). */
export function toggleAttendance(attendance: AttendanceMap, dateKey: string, staffId: number, status: AttendanceStatus): AttendanceMap {
  const day = { ...(attendance[dateKey] || {}) };
  if (day[staffId] === status) delete day[staffId];
  else day[staffId] = status;
  return { ...attendance, [dateKey]: day };
}

/** Marks everyone shown as present; keeps records of staff not shown. */
export function markAllPresent(attendance: AttendanceMap, dateKey: string, staffIds: number[]): AttendanceMap {
  const day: Record<number, AttendanceStatus> = { ...(attendance[dateKey] || {}) };
  for (const id of staffIds) day[id] = 'PRESENT';
  return { ...attendance, [dateKey]: day };
}

export interface KhataMonth {
  food: number;
  advance: number;
  total: number;
  entries: StaffKhataEntry[];
}

/** Food and advance per staff member for a month; entries newest first. */
export function staffKhataMonth(entries: StaffKhataEntry[], staffIds: number[], monthPrefix: string): Record<number, KhataMonth> {
  const acc: Record<number, { foodP: number; advP: number; entries: StaffKhataEntry[] }> = {};
  for (const id of staffIds) acc[id] = { foodP: 0, advP: 0, entries: [] };
  for (const e of entries) {
    if (!e || typeof e.dateStr !== 'string' || !e.dateStr.startsWith(monthPrefix)) continue;
    const row = (acc[e.staffId] ??= { foodP: 0, advP: 0, entries: [] });
    row.entries.push(e);
    if (e.type === 'FOOD') row.foodP += toPaise(e.amount);
    else row.advP += toPaise(e.amount);
  }
  const out: Record<number, KhataMonth> = {};
  for (const [id, r] of Object.entries(acc)) {
    out[Number(id)] = {
      food: fromPaise(r.foodP),
      advance: fromPaise(r.advP),
      total: fromPaise(r.foodP + r.advP),
      entries: [...r.entries].sort((a, b) => b.dateStr.localeCompare(a.dateStr) || (Number(b.id) || 0) - (Number(a.id) || 0)),
    };
  }
  return out;
}

export interface SalaryCalc {
  baseSalary: number;
  daysInMonth: number;
  notJoinedYet: boolean;
  eligibleDays: number;
  present: number;
  halfDay: number;
  absent: number;
  /** Present + ½ Half day, or all eligible days when nothing is marked. */
  workedUnits: number;
  attendanceMarked: boolean;
  perDayRate: number;
  earned: number;
  food: number;
  advance: number;
  deduction: number;
  netPayable: number;
}

export function salaryFor(staff: Pick<Staff, 'id' | 'joiningDate' | 'monthlySalary'>, month: string, attendance: AttendanceMap, khata: StaffKhataEntry[]): SalaryCalc {
  const baseSalary = Number(staff.monthlySalary) || 0;
  const [yr, mo] = month.split('-').map((x) => parseInt(x, 10));
  const daysInMonth = new Date(yr, mo, 0).getDate();
  const monthStart = `${month}-01`;
  const monthEnd = `${month}-${String(daysInMonth).padStart(2, '0')}`;
  const join = staff.joiningDate || monthStart;
  const notJoinedYet = join > monthEnd;
  let eligibleDays = daysInMonth;
  if (notJoinedYet) eligibleDays = 0;
  else if (join > monthStart) eligibleDays = Math.max(0, daysInMonth - (parseInt(join.slice(8, 10), 10) || 1) + 1);

  let present = 0, halfDay = 0, absent = 0;
  for (const [dateKey, day] of Object.entries(attendance)) {
    if (!dateKey.startsWith(month) || dateKey < join || !day) continue;
    const st = day[staff.id];
    if (st === 'PRESENT') present += 1;
    else if (st === 'HALF_DAY') halfDay += 1;
    else if (st === 'ABSENT') absent += 1;
  }
  const attendanceMarked = present + halfDay + absent > 0;
  const workedUnits = attendanceMarked ? present + halfDay * 0.5 : eligibleDays;
  const perDayRate = daysInMonth > 0 ? baseSalary / daysInMonth : 0;
  const earned = notJoinedYet ? 0 : Math.round(perDayRate * workedUnits);

  let foodP = 0, advP = 0;
  for (const e of khata) {
    if (!e || e.staffId !== staff.id || typeof e.dateStr !== 'string' || !e.dateStr.startsWith(month)) continue;
    if (e.type === 'FOOD') foodP += toPaise(e.amount);
    else advP += toPaise(e.amount);
  }
  const deductionP = foodP + advP;
  return {
    baseSalary,
    daysInMonth,
    notJoinedYet,
    eligibleDays,
    present,
    halfDay,
    absent,
    workedUnits,
    attendanceMarked,
    perDayRate,
    earned,
    food: fromPaise(foodP),
    advance: fromPaise(advP),
    deduction: fromPaise(deductionP),
    netPayable: fromPaise(Math.max(0, toPaise(earned) - deductionP)),
  };
}

/** "2025-12" → "December 2025". */
export function monthName(month: string): string {
  const [y, m] = month.split('-').map(Number);
  if (!y || !m) return month;
  return new Date(y, m - 1, 15).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });
}
