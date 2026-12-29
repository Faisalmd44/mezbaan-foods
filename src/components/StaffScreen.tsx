// Staff screen: accounts, attendance, staff food / advance khata, salary.
// Phase 6f: rebuilt with the kit. Rules live in src/staff/staffView.ts
// (tested); saving, permissions and closed-day checks are unchanged.
import React, { useMemo, useState } from 'react';
import { Staff, StaffRole } from '../types';
import {
  loadStaffKhata, addStaffKhataEntry, deleteStaffKhataEntry, clearStaffMonthKhata, getTodayDateStr, type StaffKhataEntry
} from '../utils/staffKhata';
import { formatPrice } from '../utils/format';
import {
  Banknote, Calendar, CheckCircle2, ChefHat, Clock, Pencil, Plus, Shield, Trash2, UserCheck, Users, Utensils, Wallet, Wrench, XCircle, ChevronDown, Lock, ArrowLeftRight
} from 'lucide-react';
import { syncFullBackupToGoogleSheet } from '../utils/googleSheetSync';
import { authController } from '../auth/authController';
import { allowChangeOn } from '../closing/guards';
import { isDayClosed } from '../closing/dailyClosing';
import {
  loadSalaryPayments, saveSalaryPayments, loadAttendance, saveAttendance as saveAttendanceData,
  type SalaryPaymentRecord, type AttendanceMap, type AttendanceStatus
} from '../data/payroll';
import {
  ROLE_OPTIONS, dayCounts, markAllPresent as markAllPresentIn, monthAttendance, monthName, roleMeta, salaryFor, staffKhataMonth, toggleAttendance
} from '../staff/staffView';
import { Badge, Button, Card, Chip, EmptyState, Input, Modal, cn } from '../ui';
import { FOCUS_RING, inputClass } from '../ui/styles';

export { getRoleLabel } from '../staff/staffView';
export type { AttendanceStatus };

interface StaffScreenProps {
  staffList: Staff[];
  currentStaff: Staff;
  onSwitchStaff: (staff: Staff) => void;
  onAddStaff: (name: string, pin: string, role: StaffRole, joiningDate?: string, monthlySalary?: number) => void;
  onUpdateStaff?: (staff: Staff) => void;
  onDeleteStaff?: (staffId: number) => void;
}

function saveAttendance(data: AttendanceMap): void {
  saveAttendanceData(data);
  // Trigger background cloud backup so attendance is always synced to Google Sheet
  syncFullBackupToGoogleSheet().catch(() => {});
}

const rupees = (n: number) => `₹${formatPrice(n)}`;

type Tab = 'ACCOUNTS' | 'ATTENDANCE' | 'KHATA' | 'SALARY';

function RoleIcon({ role }: { role: StaffRole }) {
  if (role === 'ADMIN') return <Shield className="h-5 w-5 text-brand" />;
  if (role === 'FOOD_MAKER' || role === 'KITCHEN_HELPER') return <ChefHat className="h-5 w-5 text-brand" />;
  if (role === 'WORKER') return <Wrench className="h-5 w-5 text-success" />;
  return <Users className="h-5 w-5 text-muted" />;
}

function RoleBadge({ role }: { role: StaffRole }) {
  const m = roleMeta(role);
  return (
    <Badge tone={m.tone} size="sm">
      {m.label}
    </Badge>
  );
}

const ATTENDANCE_CHOICES: { status: AttendanceStatus; label: string; icon: React.FC<{ className?: string }>; on: string }[] = [
  { status: 'PRESENT', label: 'Present', icon: CheckCircle2, on: 'border-success bg-success-soft text-success' },
  { status: 'HALF_DAY', label: 'Half day', icon: Clock, on: 'border-warning bg-warning-soft text-warning' },
  { status: 'ABSENT', label: 'Absent', icon: XCircle, on: 'border-danger bg-danger-soft text-danger' },
];

export const StaffScreen: React.FC<StaffScreenProps> = ({ staffList, currentStaff, onSwitchStaff, onAddStaff, onUpdateStaff, onDeleteStaff }) => {
  const [activeTab, setActiveTab] = useState<Tab>('ACCOUNTS');
  const [showAddDialog, setShowAddDialog] = useState(false);
  const [name, setName] = useState('');
  const [pin, setPin] = useState('');
  const [role, setRole] = useState<StaffRole>('CASHIER');
  const [joiningDate, setJoiningDate] = useState<string>(() => getTodayDateStr());
  const [monthlySalary, setMonthlySalary] = useState<string>('');
  const [editingStaff, setEditingStaff] = useState<Staff | null>(null);
  const [editJoiningDate, setEditJoiningDate] = useState<string>('');
  const [editMonthlySalary, setEditMonthlySalary] = useState<string>('');
  const [salaryMonth, setSalaryMonth] = useState<string>(() => getTodayDateStr().slice(0, 7));
  const [salaryPayments, setSalaryPayments] = useState<SalaryPaymentRecord[]>(() => loadSalaryPayments());
  const [error, setError] = useState<string | null>(null);

  // Attendance state
  const [selectedDate, setSelectedDate] = useState<string>(() => getTodayDateStr());
  const [attendance, setAttendance] = useState<AttendanceMap>(() => loadAttendance());

  // Khata & Cash Advance state
  const [khataEntries, setKhataEntries] = useState<StaffKhataEntry[]>(() => loadStaffKhata());
  const [khataMonth, setKhataMonth] = useState<string>(() => getTodayDateStr().slice(0, 7));
  const [showKhataModal, setShowKhataModal] = useState(false);
  const [khataType, setKhataType] = useState<'ADVANCE' | 'FOOD'>('ADVANCE');
  const [khataStaffId, setKhataStaffId] = useState<number>(() => staffList[0]?.id || 1);
  const [khataAmount, setKhataAmount] = useState<string>('');
  const [khataNote, setKhataNote] = useState<string>('');
  const [khataDate, setKhataDate] = useState<string>(() => getTodayDateStr());
  const [khataError, setKhataError] = useState<string | null>(null);
  const [expandedStaffId, setExpandedStaffId] = useState<number | null>(null);

  const staffIds = useMemo(() => staffList.map((s) => s.id), [staffList]);

  const openTab = (tab: Tab) => {
    // Same refresh as before when opening these tabs.
    if (tab === 'KHATA' || tab === 'SALARY') setKhataEntries(loadStaffKhata());
    if (tab === 'SALARY') setSalaryPayments(loadSalaryPayments());
    setActiveTab(tab);
  };

  const handleSaveStaff = (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!name.trim()) {
      setError('Please provide a staff/worker name');
      return;
    }
    const finalPin = pin.trim() || '0000';
    const salNum = parseFloat(monthlySalary);
    onAddStaff(name.trim(), finalPin, role, joiningDate || undefined, !isNaN(salNum) && salNum > 0 ? salNum : 0);
    setShowAddDialog(false);
    setName('');
    setPin('');
    setRole('CASHIER');
    setJoiningDate(getTodayDateStr());
    setMonthlySalary('');
    setError(null);
  };

  const openEdit = (s: Staff, blankSalary = false) => {
    setEditingStaff(s);
    setEditJoiningDate(s.joiningDate || getTodayDateStr());
    setEditMonthlySalary(!blankSalary && s.monthlySalary ? String(s.monthlySalary) : '');
  };

  const openKhata = (type: 'ADVANCE' | 'FOOD', staffId?: number) => {
    setKhataType(type);
    setKhataStaffId(staffId ?? staffList[0]?.id ?? 1);
    setKhataDate(getTodayDateStr());
    setKhataError(null);
    setShowKhataModal(true);
  };

  const handleAddKhataSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const amt = parseFloat(khataAmount);
    if (isNaN(amt) || amt <= 0) {
      setKhataError('Enter an amount above ₹0.');
      return;
    }
    if (!(await authController.requirePermission('staff.khata.add', 'adding staff food / advance'))) return;
    if (!(await allowChangeOn(khataDate, 'a staff khata entry'))) return; // Phase 4e
    const st = staffList.find((s) => s.id === Number(khataStaffId)) || staffList[0];
    if (!st) return;
    const desc = khataNote.trim() || (khataType === 'ADVANCE' ? 'Cash Advance' : 'Staff Food');
    addStaffKhataEntry(st.id, st.name, khataType, amt, desc, khataDate);
    setKhataEntries(loadStaffKhata());
    setShowKhataModal(false);
    setKhataAmount('');
    setKhataNote('');
  };

  const handleMarkAttendance = async (staffId: number, status: AttendanceStatus) => {
    const own = staffId === currentStaff.id && authController.can('attendance.own');
    if (!own && !(await authController.requirePermission('attendance.all', 'marking attendance'))) return;
    if (!(await allowChangeOn(selectedDate, 'attendance'))) return;
    setAttendance((prev) => {
      const updated = toggleAttendance(prev, selectedDate, staffId, status);
      saveAttendance(updated);
      return updated;
    });
  };

  const markAllPresent = async () => {
    if (!(await authController.requirePermission('attendance.all', 'marking attendance for everyone'))) return;
    if (!(await allowChangeOn(selectedDate, 'attendance'))) return;
    setAttendance((prev) => {
      const updated = markAllPresentIn(prev, selectedDate, staffIds);
      saveAttendance(updated);
      return updated;
    });
  };

  const deleteKhataEntry = async (entry: StaffKhataEntry) => {
    if (!(await authController.requirePermission('khata.delete', 'deleting a khata entry'))) return;
    if (!(await allowChangeOn(entry.dateStr, 'deleting a khata entry'))) return;
    const extra = entry.billNumber ? ` This also removes its bill ${entry.billNumber}.` : '';
    if (!window.confirm(`Delete ${entry.type === 'FOOD' ? 'food' : 'advance'} ${rupees(entry.amount)} for ${entry.staffName}?${extra}`)) return;
    deleteStaffKhataEntry(entry.id);
    setKhataEntries(loadStaffKhata());
  };

  const settleMonth = async (s: Staff, entries: StaffKhataEntry[], total: number) => {
    if (!(await authController.requirePermission('khata.delete', 'clearing khata entries'))) return;
    const closedDay = entries.map((x) => x.dateStr).find((d) => isDayClosed(d));
    if (closedDay && !(await allowChangeOn(closedDay, 'clearing khata entries'))) return;
    if (window.confirm(`Settle & clear all ${khataMonth} Khata entries for ${s.name} (${rupees(total)})?`)) {
      clearStaffMonthKhata(s.id, khataMonth);
      setKhataEntries(loadStaffKhata());
    }
  };

  const markPaid = async (s: Staff, netPayable: number) => {
    if (!(await authController.requirePermission('salary.manage', 'salary payments'))) return;
    if (!(await allowChangeOn(getTodayDateStr(), 'a salary payment'))) return;
    if (!window.confirm(`Mark ${rupees(netPayable)} salary PAID to ${s.name} for ${salaryMonth}?`)) return;
    const rec: SalaryPaymentRecord = { id: `sal_${Date.now()}_${s.id}`, staffId: s.id, month: salaryMonth, netPaid: netPayable, paidDate: getTodayDateStr() };
    const updated = [rec, ...salaryPayments.filter((p) => !(p.staffId === s.id && p.month === salaryMonth))];
    setSalaryPayments(updated);
    saveSalaryPayments(updated);
  };

  const undoPaid = async (rec: SalaryPaymentRecord) => {
    if (!(await authController.requirePermission('salary.manage', 'undoing a salary payment'))) return;
    if (!(await allowChangeOn(rec.paidDate, 'undoing a salary payment'))) return;
    const updated = salaryPayments.filter((p) => p.id !== rec.id);
    setSalaryPayments(updated);
    saveSalaryPayments(updated);
  };

  const monthStats = useMemo(() => monthAttendance(attendance, staffIds, selectedDate.slice(0, 7)), [attendance, staffIds, selectedDate]);
  const khataByStaff = useMemo(() => staffKhataMonth(khataEntries, staffIds, khataMonth), [khataEntries, staffIds, khataMonth]);
  const dayRecord = attendance[selectedDate] || {};
  const counts = dayCounts(dayRecord);
  const khataTotal = Object.values(khataByStaff).reduce((sum, k) => sum + k.total, 0);
  const salaries = useMemo(
    () => staffList.map((s) => ({ s, calc: salaryFor(s, salaryMonth, attendance, khataEntries), paid: salaryPayments.find((p) => p.staffId === s.id && p.month === salaryMonth) })),
    [staffList, salaryMonth, attendance, khataEntries, salaryPayments]
  );
  const payableTotal = salaries.reduce((sum, r) => sum + (r.paid ? 0 : r.calc.baseSalary > 0 ? r.calc.netPayable : 0), 0);

  const tabs: { id: Tab; label: string; icon: React.FC<{ className?: string }> }[] = [
    { id: 'ACCOUNTS', label: `Staff (${staffList.length})`, icon: Users },
    { id: 'ATTENDANCE', label: 'Attendance', icon: Calendar },
    { id: 'KHATA', label: 'Food / Adv', icon: Wallet },
    { id: 'SALARY', label: 'Salary', icon: Banknote },
  ];

  const staffName = (s: Staff) => (
    <span className="flex min-w-0 items-center gap-2">
      <span className="truncate text-sm font-semibold text-ink">{s.name}</span>
      <RoleBadge role={s.role} />
    </span>
  );

  return (
    <div className="pos-content-scroll bg-canvas">
      <div className="mx-auto w-full max-w-2xl space-y-4 px-4 pt-4 sm:px-6 sm:pt-6">
        {/* Header */}
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-[22px] font-bold leading-8 tracking-tight text-ink">Staff</h2>
            <p className="truncate text-[13px] text-muted">
              Signed in: <span className="font-semibold text-ink">{currentStaff.name}</span> ({roleMeta(currentStaff.role).label})
            </p>
          </div>
          <Button leftIcon={<Plus className="h-4 w-4" />} onClick={() => setShowAddDialog(true)}>
            Add staff
          </Button>
        </div>

        {/* Tabs */}
        <div role="tablist" aria-label="Staff sections" className="sticky top-0 z-10 -mx-4 bg-canvas px-4 py-1 sm:-mx-6 sm:px-6">
          <div className="grid grid-cols-4 gap-1 rounded-control border border-line bg-surface-2 p-1">
            {tabs.map(({ id, label, icon: Icon }) => {
              const on = activeTab === id;
              return (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={on}
                  onClick={() => openTab(id)}
                  className={cn(
                    'flex min-h-[48px] flex-col items-center justify-center gap-0.5 rounded-[10px] px-1 text-[12px] font-semibold transition-colors sm:flex-row sm:gap-1.5 sm:text-[13px]',
                    FOCUS_RING,
                    on ? 'bg-surface text-ink shadow-sm' : 'text-muted hover:text-ink'
                  )}
                >
                  <Icon className={cn('h-4 w-4', on && 'text-brand')} />
                  {label}
                </button>
              );
            })}
          </div>
        </div>

        {/* ACCOUNTS */}
        {activeTab === 'ACCOUNTS' && (
          <Card padding="none">
            <ul className="divide-y divide-line">
              {staffList.map((s) => {
                const isCurrent = s.id === currentStaff.id;
                return (
                  <li key={s.id} className={cn('flex items-center gap-2 pr-2', isCurrent && 'bg-brand-soft/50')}>
                    <button
                      type="button"
                      onClick={() => onSwitchStaff(s)}
                      aria-label={isCurrent ? `${s.name}, signed in` : `Switch to ${s.name}`}
                      className={cn('flex min-h-[64px] min-w-0 flex-1 items-center gap-3 py-2.5 pl-4 text-left', FOCUS_RING)}
                    >
                      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-control bg-surface-2">
                        <RoleIcon role={s.role} />
                      </span>
                      <span className="min-w-0 flex-1">
                        {staffName(s)}
                        <span className="block truncate text-[12px] text-muted tabular-nums">
                          {s.joiningDate ? `Joined ${s.joiningDate}` : roleMeta(s.role).label}
                          {s.monthlySalary && s.monthlySalary > 0 ? ` · ${rupees(s.monthlySalary)}/mo` : ''}
                        </span>
                      </span>
                    </button>
                    {isCurrent ? (
                      <Badge tone="brand">
                        <UserCheck className="h-3.5 w-3.5" /> You
                      </Badge>
                    ) : (
                      <Button variant="secondary" leftIcon={<ArrowLeftRight className="h-4 w-4" />} onClick={() => onSwitchStaff(s)} className="hidden sm:inline-flex">
                        Switch
                      </Button>
                    )}
                    {onUpdateStaff && (
                      <Button variant="ghost" size="icon" aria-label={`Edit ${s.name}'s joining date and salary`} onClick={() => openEdit(s)}>
                        <Pencil className="h-4 w-4 text-muted" />
                      </Button>
                    )}
                    {!isCurrent && onDeleteStaff && s.role !== 'ADMIN' && (
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={`Remove ${s.name}`}
                        onClick={() => {
                          if (window.confirm(`Remove ${s.name} from staff list?`)) onDeleteStaff(s.id);
                        }}
                      >
                        <Trash2 className="h-4 w-4 text-danger" />
                      </Button>
                    )}
                  </li>
                );
              })}
            </ul>
          </Card>
        )}

        {/* ATTENDANCE */}
        {activeTab === 'ATTENDANCE' && (
          <div className="space-y-4">
            <Card padding="lg" className="space-y-4">
              <div className="flex flex-wrap items-end justify-between gap-3">
                <Input
                  label="Date"
                  type="date"
                  value={selectedDate}
                  max={getTodayDateStr()}
                  onChange={(e) => e.target.value && setSelectedDate(e.target.value)}
                  wrapperClassName="w-full sm:w-[180px]"
                  className="tabular-nums"
                />
                <Button variant="secondary" leftIcon={<CheckCircle2 className="h-4 w-4 text-success" />} onClick={markAllPresent} className="w-full sm:w-auto">
                  Mark all present
                </Button>
              </div>
              <dl className="grid grid-cols-3 gap-2">
                {([
                  ['Present', counts.present, 'bg-success-soft text-success'],
                  ['Half day', counts.halfDay, 'bg-warning-soft text-warning'],
                  ['Absent', counts.absent, 'bg-danger-soft text-danger'],
                ] as const).map(([label, value, tone]) => (
                  <div key={label} className={cn('rounded-control px-3 py-2', tone)}>
                    <dt className="text-[12px] font-medium">{label}</dt>
                    <dd className="text-lg font-bold tabular-nums">{value}</dd>
                  </div>
                ))}
              </dl>
            </Card>

            <Card padding="none">
              <ul className="divide-y divide-line">
                {staffList.map((s) => {
                  const status = dayRecord[s.id];
                  const m = monthStats[s.id] || { present: 0, halfDay: 0, absent: 0 };
                  return (
                    <li key={s.id} className="space-y-2.5 px-4 py-3">
                      <div className="flex items-center justify-between gap-3">
                        {staffName(s)}
                        <span className="shrink-0 text-[12px] text-muted tabular-nums" title={`This month (${selectedDate.slice(0, 7)})`}>
                          <span className="font-semibold text-success">{m.present}P</span> · <span className="font-semibold text-warning">{m.halfDay}H</span> ·{' '}
                          <span className="font-semibold text-danger">{m.absent}A</span>
                        </span>
                      </div>
                      <div className="grid grid-cols-3 gap-2" role="group" aria-label={`Attendance for ${s.name}`}>
                        {ATTENDANCE_CHOICES.map(({ status: st, label, icon: Icon, on }) => (
                          <Chip key={st} block selected={status === st} onClick={() => handleMarkAttendance(s.id, st)} className={cn('px-2', status === st && on)}>
                            <Icon className="h-4 w-4" />
                            {label}
                          </Chip>
                        ))}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </Card>
          </div>
        )}

        {/* FOOD / ADVANCE KHATA */}
        {activeTab === 'KHATA' && (
          <div className="space-y-4">
            <Card padding="lg" className="space-y-4">
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div>
                  <p className="text-[13px] font-medium text-muted">Food + advances · {monthName(khataMonth)}</p>
                  <p className="mt-1 text-[28px] font-bold leading-9 tabular-nums text-ink">{rupees(khataTotal)}</p>
                </div>
                <Input
                  type="month"
                  aria-label="Month"
                  value={khataMonth}
                  onChange={(e) => e.target.value && setKhataMonth(e.target.value)}
                  wrapperClassName="w-full space-y-0 sm:w-[180px]"
                  className="tabular-nums"
                />
              </div>
              <div className="grid grid-cols-1 gap-2 min-[380px]:grid-cols-2 [&>button]:px-3">
                <Button variant="secondary" size="lg" leftIcon={<Wallet className="h-5 w-5" />} onClick={() => openKhata('ADVANCE')}>
                  Cash advance
                </Button>
                <Button size="lg" leftIcon={<Utensils className="h-5 w-5" />} onClick={() => openKhata('FOOD')}>
                  Staff food
                </Button>
              </div>
              <p className="text-[12px] text-muted">Food and advances are taken off the month's salary in the Salary tab.</p>
            </Card>

            <Card padding="none">
              <ul className="divide-y divide-line">
                {staffList.map((s) => {
                  const k = khataByStaff[s.id] || { food: 0, advance: 0, total: 0, entries: [] };
                  const open = expandedStaffId === s.id;
                  return (
                    <li key={s.id}>
                      <button
                        type="button"
                        aria-expanded={open}
                        onClick={() => setExpandedStaffId(open ? null : s.id)}
                        className={cn('flex min-h-[64px] w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-surface-2', FOCUS_RING, open && 'bg-surface-2')}
                      >
                        <span className="min-w-0 flex-1">
                          {staffName(s)}
                          <span className="block text-[12px] text-muted tabular-nums">
                            Food {rupees(k.food)} · Advance {rupees(k.advance)} · {k.entries.length} {k.entries.length === 1 ? 'entry' : 'entries'}
                          </span>
                        </span>
                        <span className="text-[15px] font-bold tabular-nums text-ink">{rupees(k.total)}</span>
                        <ChevronDown className={cn('h-4 w-4 shrink-0 text-faint transition-transform', open && 'rotate-180')} aria-hidden="true" />
                      </button>
                      {open && (
                        <div className="space-y-3 border-t border-line px-4 pb-4 pt-3">
                          <div className="flex flex-wrap gap-2">
                            <Button variant="secondary" leftIcon={<Wallet className="h-4 w-4" />} onClick={() => openKhata('ADVANCE', s.id)}>
                              Advance
                            </Button>
                            <Button variant="secondary" leftIcon={<Utensils className="h-4 w-4" />} onClick={() => openKhata('FOOD', s.id)}>
                              Food
                            </Button>
                          </div>
                          {k.entries.length === 0 ? (
                            <p className="text-[13px] text-muted">No food or advance in {monthName(khataMonth)}.</p>
                          ) : (
                            <>
                              <ul className="divide-y divide-line rounded-control border border-line">
                                {k.entries.map((entry) => (
                                  <li key={entry.id} className="flex items-center gap-2 py-1.5 pl-3 pr-1">
                                    <div className="min-w-0 flex-1 py-1">
                                      <p className="flex items-center gap-1.5">
                                        <Badge size="sm" tone={entry.type === 'FOOD' ? 'brand' : 'info'}>
                                          {entry.type === 'FOOD' ? 'Food' : 'Advance'}
                                        </Badge>
                                        <span className="truncate text-[13px] font-medium text-ink">{entry.description}</span>
                                      </p>
                                      <p className="mt-0.5 text-[12px] text-muted tabular-nums">
                                        {entry.dateStr}
                                        {entry.billNumber ? ` · ${entry.billNumber}` : ''}
                                      </p>
                                    </div>
                                    <span className="text-[13px] font-semibold tabular-nums text-ink">{rupees(entry.amount)}</span>
                                    <Button variant="ghost" size="icon" aria-label={`Delete ${rupees(entry.amount)} on ${entry.dateStr}`} onClick={() => deleteKhataEntry(entry)}>
                                      <Trash2 className="h-4 w-4 text-danger" />
                                    </Button>
                                  </li>
                                ))}
                              </ul>
                              <Button variant="secondary" fullWidth leftIcon={<CheckCircle2 className="h-4 w-4 text-success" />} onClick={() => settleMonth(s, k.entries, k.total)}>
                                Settle & clear {monthName(khataMonth)} ({rupees(k.total)})
                              </Button>
                            </>
                          )}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            </Card>
          </div>
        )}

        {/* SALARY */}
        {activeTab === 'SALARY' && (
          <div className="space-y-4">
            <Card padding="lg" className="space-y-3">
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div>
                  <p className="text-[13px] font-medium text-muted">Still to pay · {monthName(salaryMonth)}</p>
                  <p className="mt-1 text-[28px] font-bold leading-9 tabular-nums text-ink">{rupees(payableTotal)}</p>
                </div>
                <Input
                  type="month"
                  aria-label="Salary month"
                  value={salaryMonth}
                  onChange={(e) => e.target.value && setSalaryMonth(e.target.value)}
                  wrapperClassName="w-full space-y-0 sm:w-[180px]"
                  className="tabular-nums"
                />
              </div>
              <p className="text-[12px] text-muted">
                Days from the joining date and attendance (Present = 1, Half day = ½; if nothing is marked, all days since joining), minus food and advances.
              </p>
            </Card>

            {staffList.length === 0 && (
              <Card padding="none">
                <EmptyState icon={<Users />} title="No staff yet" />
              </Card>
            )}

            {salaries.map(({ s, calc, paid }) => (
              <Card key={s.id} padding="lg" className="space-y-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    {staffName(s)}
                    <p className="mt-0.5 text-[12px] text-muted tabular-nums">
                      Joined {s.joiningDate || 'not set'} · {rupees(calc.baseSalary)}/mo
                    </p>
                  </div>
                  {onUpdateStaff && (
                    <Button variant="ghost" size="icon" aria-label={`Edit ${s.name}'s joining date and salary`} onClick={() => openEdit(s)}>
                      <Pencil className="h-4 w-4 text-muted" />
                    </Button>
                  )}
                </div>

                {calc.baseSalary <= 0 ? (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-control border border-warning/25 bg-warning-soft px-3 py-2">
                    <span className="text-[13px] text-ink">Set the monthly salary and joining date to calculate pay.</span>
                    {onUpdateStaff && (
                      <Button variant="secondary" onClick={() => openEdit(s, true)}>
                        Set now
                      </Button>
                    )}
                  </div>
                ) : calc.notJoinedYet ? (
                  <p className="rounded-control bg-surface-2 px-3 py-2 text-[13px] text-muted">
                    Joining date ({s.joiningDate}) is after {monthName(salaryMonth)}.
                  </p>
                ) : (
                  <>
                    <dl className="grid grid-cols-3 gap-2">
                      <div className="rounded-control bg-surface-2 px-3 py-2">
                        <dt className="text-[12px] text-muted">Days worked</dt>
                        <dd className="text-sm font-semibold tabular-nums text-ink">
                          {calc.workedUnits} / {calc.eligibleDays}
                        </dd>
                        <dd className="text-[11px] text-muted tabular-nums">
                          {calc.attendanceMarked ? `${calc.present}P ${calc.halfDay}H ${calc.absent}A` : 'not marked'}
                        </dd>
                      </div>
                      <div className="rounded-control bg-surface-2 px-3 py-2">
                        <dt className="text-[12px] text-muted">Earned</dt>
                        <dd className="text-sm font-semibold tabular-nums text-success">{rupees(calc.earned)}</dd>
                        <dd className="text-[11px] text-muted tabular-nums">₹{Math.round(calc.perDayRate)}/day</dd>
                      </div>
                      <div className="rounded-control bg-surface-2 px-3 py-2">
                        <dt className="text-[12px] text-muted">Food + adv</dt>
                        <dd className="text-sm font-semibold tabular-nums text-danger">−{rupees(calc.deduction)}</dd>
                        <dd className="text-[11px] text-muted tabular-nums">
                          F ₹{Math.round(calc.food)} · A ₹{Math.round(calc.advance)}
                        </dd>
                      </div>
                    </dl>
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <p className="text-[12px] text-muted">Net payable</p>
                        <p className="text-[22px] font-bold tabular-nums text-ink">{rupees(calc.netPayable)}</p>
                      </div>
                      {paid ? (
                        <div className="flex items-center gap-1">
                          <Badge tone="success">
                            <CheckCircle2 className="h-3.5 w-3.5" /> Paid {rupees(paid.netPaid)} · {paid.paidDate}
                          </Badge>
                          <Button variant="ghost" className="text-danger" onClick={() => undoPaid(paid)}>
                            Undo
                          </Button>
                        </div>
                      ) : (
                        <Button size="lg" leftIcon={<Banknote className="h-5 w-5" />} onClick={() => markPaid(s, calc.netPayable)}>
                          Mark paid {rupees(calc.netPayable)}
                        </Button>
                      )}
                    </div>
                  </>
                )}
              </Card>
            ))}
          </div>
        )}
      </div>

      {/* Add food / advance */}
      {showKhataModal && (
        <Modal
          open
          size="sm"
          onClose={() => setShowKhataModal(false)}
          title={khataType === 'ADVANCE' ? 'Cash advance' : 'Staff food'}
          description="Taken off this person's salary for the month."
          footer={
            <>
              <Button variant="secondary" onClick={() => setShowKhataModal(false)}>
                Cancel
              </Button>
              <Button size="lg" onClick={() => handleAddKhataSubmit()}>
                Save{parseFloat(khataAmount) > 0 ? ` ${rupees(parseFloat(khataAmount))}` : ''}
              </Button>
            </>
          }
        >
          <form onSubmit={handleAddKhataSubmit} className="space-y-4">
            <div className="grid grid-cols-2 gap-2" role="group" aria-label="Type">
              <Chip block selected={khataType === 'ADVANCE'} onClick={() => setKhataType('ADVANCE')}>
                Cash advance
              </Chip>
              <Chip block selected={khataType === 'FOOD'} onClick={() => setKhataType('FOOD')}>
                Staff food
              </Chip>
            </div>
            <div className="space-y-1.5">
              <label htmlFor="staff-khata-person" className="block text-[13px] font-medium text-ink">
                Staff / worker
              </label>
              <select id="staff-khata-person" value={khataStaffId} onChange={(e) => setKhataStaffId(Number(e.target.value))} className={inputClass()}>
                {staffList.map((st) => (
                  <option key={st.id} value={st.id}>
                    {st.name} ({roleMeta(st.role).label})
                  </option>
                ))}
              </select>
            </div>
            <Input
              label="Amount"
              numeric
              type="number"
              step="any"
              min="0"
              prefix="₹"
              value={khataAmount}
              onChange={(e) => {
                setKhataAmount(e.target.value);
                setKhataError(null);
              }}
              placeholder="e.g. 500"
              className="text-lg font-bold"
              error={khataError ?? undefined}
            />
            <Input label="Date" type="date" value={khataDate} max={getTodayDateStr()} onChange={(e) => e.target.value && setKhataDate(e.target.value)} />
            <Input
              label="Note / items (optional)"
              value={khataNote}
              onChange={(e) => setKhataNote(e.target.value)}
              placeholder={khataType === 'ADVANCE' ? 'e.g. Mid-month salary advance' : 'e.g. 1 Chicken Roll + Cold Drink'}
            />
            <button type="submit" className="hidden" aria-hidden="true" tabIndex={-1} />
          </form>
        </Modal>
      )}

      {/* Edit joining date & salary */}
      {editingStaff && onUpdateStaff && (
        <Modal
          open
          size="sm"
          onClose={() => setEditingStaff(null)}
          title={`${editingStaff.name}: joining & salary`}
          footer={
            <>
              <Button variant="secondary" onClick={() => setEditingStaff(null)}>
                Cancel
              </Button>
              <Button
                size="lg"
                onClick={() => {
                  const sal = parseFloat(editMonthlySalary);
                  onUpdateStaff({ ...editingStaff, joiningDate: editJoiningDate || undefined, monthlySalary: !isNaN(sal) && sal > 0 ? sal : 0 });
                  setEditingStaff(null);
                }}
              >
                Save
              </Button>
            </>
          }
        >
          <div className="space-y-4">
            <Input label="Date of joining" type="date" value={editJoiningDate} onChange={(e) => setEditJoiningDate(e.target.value)} />
            <Input
              label="Monthly salary"
              numeric
              type="number"
              step="any"
              min="0"
              prefix="₹"
              value={editMonthlySalary}
              onChange={(e) => setEditMonthlySalary(e.target.value)}
              placeholder="e.g. 12000"
              className="text-lg font-bold"
            />
          </div>
        </Modal>
      )}

      {/* Add staff */}
      {showAddDialog && (
        <Modal
          open
          size="sm"
          onClose={() => setShowAddDialog(false)}
          title="Add staff / worker"
          footer={
            <>
              <Button variant="secondary" onClick={() => setShowAddDialog(false)}>
                Cancel
              </Button>
              <Button size="lg" onClick={() => handleSaveStaff()}>
                Save staff
              </Button>
            </>
          }
        >
          <form onSubmit={handleSaveStaff} className="space-y-4">
            <Input
              label="Full name"
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                setError(null);
              }}
              placeholder="e.g. Harish / Imran"
              error={error ?? undefined}
            />
            <div>
              <p className="mb-1.5 text-[13px] font-medium text-ink">Role</p>
              <div className="grid grid-cols-2 gap-2" role="group" aria-label="Role">
                {ROLE_OPTIONS.map((opt) => (
                  <Chip key={opt.value} block selected={role === opt.value} onClick={() => setRole(opt.value)}>
                    {opt.label}
                  </Chip>
                ))}
              </div>
            </div>
            <Input
              label="Starting PIN (optional)"
              type="password"
              inputMode="numeric"
              maxLength={6}
              value={pin}
              onChange={(e) => setPin(e.target.value)}
              placeholder="4–6 digits, default 0000"
              prefix={<Lock />}
              hint="They choose their own PIN the first time they sign in."
            />
            <div className="grid grid-cols-2 gap-3">
              <Input label="Date of joining" type="date" value={joiningDate} onChange={(e) => setJoiningDate(e.target.value)} />
              <Input
                label="Monthly salary"
                numeric
                type="number"
                step="any"
                min="0"
                prefix="₹"
                value={monthlySalary}
                onChange={(e) => setMonthlySalary(e.target.value)}
                placeholder="e.g. 12000"
              />
            </div>
            <button type="submit" className="hidden" aria-hidden="true" tabIndex={-1} />
          </form>
        </Modal>
      )}
    </div>
  );
};
