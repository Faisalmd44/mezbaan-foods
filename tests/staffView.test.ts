// Phase 6f: staff attendance, food/advance and salary rules (moved out of StaffScreen).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dayCounts, getRoleLabel, markAllPresent, monthAttendance, monthName, roleMeta, salaryFor, staffKhataMonth, toggleAttendance } from '../src/staff/staffView';
import type { AttendanceMap } from '../src/data/payroll';
import type { StaffKhataEntry } from '../src/utils/staffKhata';

const att: AttendanceMap = {
  '2025-12-01': { 1: 'PRESENT', 2: 'PRESENT' },
  '2025-12-02': { 1: 'HALF_DAY', 2: 'ABSENT' },
  '2025-12-15': { 1: 'PRESENT', 2: 'PRESENT', 3: 'PRESENT' },
  '2025-11-30': { 1: 'PRESENT' },
  '2025-12-20': null as never
};

let id = 0;
const k = (staffId: number, type: 'FOOD' | 'ADVANCE', amount: number, dateStr: string): StaffKhataEntry =>
  ({ id: ++id, staffId, staffName: `S${staffId}`, type, amount, description: '', dateStr, timestamp: id }) as StaffKhataEntry;
const khata = [k(1, 'FOOD', 120.5, '2025-12-03'), k(1, 'ADVANCE', 1000, '2025-12-10'), k(1, 'FOOD', 99, '2025-11-28'), k(2, 'FOOD', 40.25, '2025-12-04')];

test('day and month attendance counts (month stats also cover staff not in the list)', () => {
  assert.deepEqual(dayCounts(att['2025-12-02']), { present: 0, halfDay: 1, absent: 1 });
  assert.deepEqual(dayCounts(undefined), { present: 0, halfDay: 0, absent: 0 });
  const m = monthAttendance(att, [1, 2], '2025-12');
  assert.deepEqual(m[1], { present: 2, halfDay: 1, absent: 0 });
  assert.deepEqual(m[2], { present: 2, halfDay: 0, absent: 1 });
  assert.deepEqual(m[3], { present: 1, halfDay: 0, absent: 0 });
});

test('tapping a status sets it; tapping it again clears it; mark-all keeps others', () => {
  const a = toggleAttendance({}, '2025-12-05', 1, 'PRESENT');
  assert.deepEqual(a, { '2025-12-05': { 1: 'PRESENT' } });
  const b = toggleAttendance(a, '2025-12-05', 1, 'HALF_DAY');
  assert.equal(b['2025-12-05'][1], 'HALF_DAY');
  const c = toggleAttendance(b, '2025-12-05', 1, 'HALF_DAY');
  assert.deepEqual(c['2025-12-05'], {});
  const d = markAllPresent({ '2025-12-05': { 9: 'ABSENT' } }, '2025-12-05', [1, 2]);
  assert.deepEqual(d['2025-12-05'], { 9: 'ABSENT', 1: 'PRESENT', 2: 'PRESENT' });
  assert.deepEqual(a, { '2025-12-05': { 1: 'PRESENT' } }, 'inputs are not changed');
});

test('food / advance per month, exact to the paisa, newest first', () => {
  const m = staffKhataMonth(khata, [1, 2, 4], '2025-12');
  assert.deepEqual([m[1].food, m[1].advance, m[1].total], [120.5, 1000, 1120.5]);
  assert.deepEqual(m[1].entries.map((e) => e.dateStr), ['2025-12-10', '2025-12-03']);
  assert.equal(m[2].total, 40.25);
  assert.deepEqual(m[4], { food: 0, advance: 0, total: 0, entries: [] });
});

test('salary: attendance marked → Present + ½ Half day, minus food and advance', () => {
  const s = salaryFor({ id: 1, monthlySalary: 15500, joiningDate: '2025-01-01' }, '2025-12', att, khata);
  assert.equal(s.daysInMonth, 31);
  assert.equal(s.eligibleDays, 31);
  assert.deepEqual([s.present, s.halfDay, s.absent], [2, 1, 0]);
  assert.equal(s.workedUnits, 2.5);
  assert.equal(s.earned, 1250, 'round(15500 / 31 × 2.5)');
  assert.equal(s.deduction, 1120.5);
  assert.equal(s.netPayable, 129.5);
});

test('salary: nothing marked → paid for every day since joining (prorated)', () => {
  const s = salaryFor({ id: 7, monthlySalary: 12000, joiningDate: '2025-12-21' }, '2025-12', att, []);
  assert.equal(s.eligibleDays, 11);
  assert.equal(s.attendanceMarked, false);
  assert.equal(s.workedUnits, 11);
  assert.equal(s.earned, 4258, 'round(12000 / 31 × 11)');
  assert.equal(s.netPayable, 4258);
});

test('salary: attendance before the joining date is ignored; future joiners earn nothing; never below 0', () => {
  const s = salaryFor({ id: 2, monthlySalary: 9300, joiningDate: '2025-12-10' }, '2025-12', att, khata);
  assert.deepEqual([s.present, s.halfDay, s.absent], [1, 0, 0], 'only 15 Dec counts');
  assert.equal(s.earned, 300);
  assert.equal(s.netPayable, 259.75);
  const later = salaryFor({ id: 2, monthlySalary: 9300, joiningDate: '2026-01-05' }, '2025-12', att, khata);
  assert.equal(later.notJoinedYet, true);
  assert.equal(later.earned, 0);
  assert.equal(later.netPayable, 0);
  const owing = salaryFor({ id: 1, monthlySalary: 3100, joiningDate: '2025-01-01' }, '2025-12', att, khata);
  assert.equal(owing.netPayable, 0, 'advance bigger than pay');
  assert.equal(salaryFor({ id: 1 }, '2025-12', att, khata).baseSalary, 0, 'no salary set');
});

test('February and leap years', () => {
  assert.equal(salaryFor({ id: 9, monthlySalary: 2900 }, '2024-02', {}, []).daysInMonth, 29);
  assert.equal(salaryFor({ id: 9, monthlySalary: 2800 }, '2025-02', {}, []).earned, 2800);
});

test('role labels and month names', () => {
  assert.equal(getRoleLabel('KITCHEN_HELPER'), 'Kitchen Helper');
  assert.equal(roleMeta('ADMIN').label, 'Admin');
  assert.equal(monthName('2025-12'), 'December 2025');
});
