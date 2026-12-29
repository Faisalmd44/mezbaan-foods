import React, { useState, useMemo } from 'react';
import { Staff, StaffRole } from '../types';
import {
  loadStaffKhata,
  addStaffKhataEntry,
  deleteStaffKhataEntry,
  clearStaffMonthKhata,
  getTodayDateStr,
  StaffKhataEntry
} from '../utils/staffKhata';
import { formatPrice } from '../utils/format';
import {
  Users,
  UserCheck,
  Plus,
  X,
  Shield,
  Lock,
  ChefHat,
  Wrench,
  Calendar,
  CheckCircle2,
  Clock,
  XCircle,
  Trash2,
  Wallet,
  Utensils,
  Banknote,
  Edit3
} from 'lucide-react';

interface StaffScreenProps {
  staffList: Staff[];
  currentStaff: Staff;
  onSwitchStaff: (staff: Staff) => void;
  onAddStaff: (name: string, pin: string, role: StaffRole, joiningDate?: string, monthlySalary?: number) => void;
  onUpdateStaff?: (staff: Staff) => void;
  onDeleteStaff?: (staffId: number) => void;
}

import { syncFullBackupToGoogleSheet } from '../utils/googleSheetSync';
import { authController } from '../auth/authController';
import { allowChangeOn } from '../closing/guards';
import { isDayClosed } from '../closing/dailyClosing';
import {
  loadSalaryPayments,
  saveSalaryPayments,
  loadAttendance,
  saveAttendance as saveAttendanceData,
  type SalaryPaymentRecord,
  type AttendanceMap,
  type AttendanceStatus
} from '../data/payroll';

export type { AttendanceStatus };

function saveAttendance(data: AttendanceMap): void {
  saveAttendanceData(data);
  // Trigger background cloud backup so attendance is always synced to Google Sheet
  syncFullBackupToGoogleSheet().catch(() => {});
}

const ROLE_OPTIONS: { value: StaffRole; label: string; badgeClass: string }[] = [
  { value: 'CASHIER', label: 'Cashier', badgeClass: 'bg-blue-50 text-blue-700 border-blue-200' },
  { value: 'FOOD_MAKER', label: 'Food Maker', badgeClass: 'bg-orange-50 text-orange-700 border-orange-200' },
  { value: 'KITCHEN_HELPER', label: 'Kitchen Helper', badgeClass: 'bg-amber-50 text-amber-700 border-amber-200' },
  { value: 'WORKER', label: 'Worker', badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  { value: 'ADMIN', label: 'Admin', badgeClass: 'bg-purple-50 text-purple-700 border-purple-200' },
];

export const getRoleLabel = (role: StaffRole): string => {
  return ROLE_OPTIONS.find((r) => r.value === role)?.label || role;
};

export const StaffScreen: React.FC<StaffScreenProps> = ({
  staffList,
  currentStaff,
  onSwitchStaff,
  onAddStaff,
  onUpdateStaff,
  onDeleteStaff
}) => {
  const [activeTab, setActiveTab] = useState<'ACCOUNTS' | 'ATTENDANCE' | 'KHATA' | 'SALARY'>('ACCOUNTS');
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
  const [expandedStaffId, setExpandedStaffId] = useState<number | null>(null);

  const handleSaveStaff = (e: React.FormEvent) => {
    e.preventDefault();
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

  const handleAddKhataSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const amt = parseFloat(khataAmount);
    if (isNaN(amt) || amt <= 0) return;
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
      const dayRecords = { ...(prev[selectedDate] || {}) };
      if (dayRecords[staffId] === status) {
        delete dayRecords[staffId];
      } else {
        dayRecords[staffId] = status;
      }
      const updated: AttendanceMap = {
        ...prev,
        [selectedDate]: dayRecords
      };
      saveAttendance(updated);
      return updated;
    });
  };

  const markAllPresent = async () => {
    if (!(await authController.requirePermission('attendance.all', 'marking attendance for everyone'))) return;
    if (!(await allowChangeOn(selectedDate, 'attendance'))) return;
    setAttendance((prev) => {
      // Adds to the day's records (keeps entries of staff not shown in this list).
      const dayRecords: Record<number, AttendanceStatus> = { ...(prev[selectedDate] || {}) };
      for (const s of staffList) {
        dayRecords[s.id] = 'PRESENT';
      }
      const updated: AttendanceMap = {
        ...prev,
        [selectedDate]: dayRecords
      };
      saveAttendance(updated);
      return updated;
    });
  };

  const selectedMonthPrefix = selectedDate.slice(0, 7);

  const monthlyStats = useMemo(() => {
    const stats: Record<number, { present: number; halfDay: number; absent: number }> = {};
    for (const s of staffList) {
      stats[s.id] = { present: 0, halfDay: 0, absent: 0 };
    }
    for (const [dateKey, dayMap] of Object.entries(attendance)) {
      if (!dateKey.startsWith(selectedMonthPrefix)) continue;
      for (const [idStr, status] of Object.entries(dayMap)) {
        const id = Number(idStr);
        if (!stats[id]) stats[id] = { present: 0, halfDay: 0, absent: 0 };
        if (status === 'PRESENT') stats[id].present += 1;
        else if (status === 'HALF_DAY') stats[id].halfDay += 1;
        else if (status === 'ABSENT') stats[id].absent += 1;
      }
    }
    return stats;
  }, [attendance, staffList, selectedMonthPrefix]);

  const monthKhataSummary = useMemo(() => {
    const byStaff: Record<number, { foodTotal: number; advanceTotal: number; grandTotal: number; entries: StaffKhataEntry[] }> = {};
    for (const s of staffList) {
      byStaff[s.id] = { foodTotal: 0, advanceTotal: 0, grandTotal: 0, entries: [] };
    }
    for (const entry of khataEntries) {
      if (!entry.dateStr.startsWith(khataMonth)) continue;
      if (!byStaff[entry.staffId]) {
        byStaff[entry.staffId] = { foodTotal: 0, advanceTotal: 0, grandTotal: 0, entries: [] };
      }
      byStaff[entry.staffId].entries.push(entry);
      if (entry.type === 'FOOD') byStaff[entry.staffId].foodTotal += entry.amount;
      else byStaff[entry.staffId].advanceTotal += entry.amount;
      byStaff[entry.staffId].grandTotal += entry.amount;
    }
    return byStaff;
  }, [khataEntries, staffList, khataMonth]);

  const dayRecord = attendance[selectedDate] || {};
  const presentCount = Object.values(dayRecord).filter((v) => v === 'PRESENT').length;
  const halfDayCount = Object.values(dayRecord).filter((v) => v === 'HALF_DAY').length;
  const absentCount = Object.values(dayRecord).filter((v) => v === 'ABSENT').length;

  return (
    <div className="flex-1 overflow-y-auto p-4 max-w-2xl mx-auto w-full pb-safe-nav">
      {/* Header */}
      <div className="flex items-center justify-between mb-3">
        <div>
          <h2 className="text-xl font-bold text-[#1E1E24]">Staff & Khata</h2>
          <p className="text-xs text-[#FF6B35] font-semibold mt-0.5">
            Active: {currentStaff.name} ({getRoleLabel(currentStaff.role)})
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowAddDialog(true)}
          className="py-2 px-3.5 bg-[#1E1E24] text-white rounded-xl text-xs font-bold hover:bg-black transition-all flex items-center gap-1.5 shadow-xs"
        >
          <Plus className="w-4 h-4" />
          <span>Add Staff</span>
        </button>
      </div>

      {/* Sub-navigation Tabs */}
      <div className="grid grid-cols-4 gap-1 bg-[#F4F5F7] p-1 rounded-xl border border-[#E2E4E8] mb-4">
        <button
          type="button"
          onClick={() => setActiveTab('ACCOUNTS')}
          className={`py-2 px-1 rounded-lg text-[10px] font-bold flex items-center justify-center gap-1 transition-all ${
            activeTab === 'ACCOUNTS'
              ? 'bg-[#1E1E24] text-white shadow-2xs'
              : 'text-[#6B6B75] hover:text-[#1E1E24]'
          }`}
        >
          <Users className="w-3.5 h-3.5 shrink-0" />
          <span>Staff ({staffList.length})</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('ATTENDANCE')}
          className={`py-2 px-1 rounded-lg text-[10px] font-bold flex items-center justify-center gap-1 transition-all ${
            activeTab === 'ATTENDANCE'
              ? 'bg-[#1E1E24] text-white shadow-2xs'
              : 'text-[#6B6B75] hover:text-[#1E1E24]'
          }`}
        >
          <Calendar className="w-3.5 h-3.5 shrink-0" />
          <span>Attendance</span>
        </button>

        <button
          type="button"
          onClick={() => {
            setKhataEntries(loadStaffKhata());
            setActiveTab('KHATA');
          }}
          className={`py-2 px-1 rounded-lg text-[10px] font-bold flex items-center justify-center gap-1 transition-all ${
            activeTab === 'KHATA'
              ? 'bg-[#1E1E24] text-white shadow-2xs'
              : 'text-[#6B6B75] hover:text-[#1E1E24]'
          }`}
        >
          <Wallet className="w-3.5 h-3.5 shrink-0" />
          <span>Food/Adv</span>
        </button>

        <button
          type="button"
          onClick={() => {
            setKhataEntries(loadStaffKhata());
            setSalaryPayments(loadSalaryPayments());
            setActiveTab('SALARY');
          }}
          className={`py-2 px-1 rounded-lg text-[10px] font-bold flex items-center justify-center gap-1 transition-all ${
            activeTab === 'SALARY'
              ? 'bg-[#1E1E24] text-white shadow-2xs'
              : 'text-[#6B6B75] hover:text-[#1E1E24]'
          }`}
        >
          <Banknote className="w-3.5 h-3.5 shrink-0" />
          <span>Salary</span>
        </button>
      </div>

      {activeTab === 'ACCOUNTS' && (
        <div className="space-y-2.5">
          {staffList.map((s) => {
            const isCurrent = s.id === currentStaff.id;
            const roleMeta = ROLE_OPTIONS.find((r) => r.value === s.role) || ROLE_OPTIONS[0];
            return (
              <div
                key={s.id}
                onClick={() => onSwitchStaff(s)}
                className={`rounded-2xl border p-4 flex items-center justify-between cursor-pointer transition-all ${
                  isCurrent
                    ? 'bg-[#1E1E24] text-white border-[#1E1E24] shadow-md'
                    : 'bg-white text-[#1E1E24] border-[#E2E4E8] hover:border-neutral-400'
                }`}
              >
                <div className="flex items-center gap-3">
                  <div
                    className={`w-10 h-10 rounded-xl flex items-center justify-center ${
                      isCurrent ? 'bg-white/10 text-white' : 'bg-[#F8F9FA] text-[#1E1E24]'
                    }`}
                  >
                    {s.role === 'ADMIN' ? (
                      <Shield className="w-5 h-5 text-[#FF6B35]" />
                    ) : s.role === 'FOOD_MAKER' || s.role === 'KITCHEN_HELPER' ? (
                      <ChefHat className="w-5 h-5 text-[#FF6B35]" />
                    ) : s.role === 'WORKER' ? (
                      <Wrench className="w-5 h-5 text-emerald-600" />
                    ) : (
                      <Users className="w-5 h-5 text-[#6B6B75]" />
                    )}
                  </div>
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <h4 className="font-bold text-sm leading-tight">{s.name}</h4>
                      <span
                        className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                          isCurrent ? 'bg-white/15 text-white border-white/20' : roleMeta.badgeClass
                        }`}
                      >
                        {roleMeta.label}
                      </span>
                    </div>
                    <span
                      className={`text-xs block mt-0.5 ${
                        isCurrent ? 'text-white/70' : 'text-[#6B6B75]'
                      }`}
                    >
                      {s.joiningDate ? `Joined: ${s.joiningDate}` : `Designation: ${roleMeta.label}`}
                      {s.monthlySalary && s.monthlySalary > 0 ? ` • ₹${formatPrice(s.monthlySalary)}/mo` : ''}
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  {onUpdateStaff && (
                    <button
                      type="button"
                      title="Edit Joining Date & Salary"
                      onClick={(e) => {
                        e.stopPropagation();
                        setEditingStaff(s);
                        setEditJoiningDate(s.joiningDate || getTodayDateStr());
                        setEditMonthlySalary(s.monthlySalary ? String(s.monthlySalary) : '');
                      }}
                      className={`p-1.5 rounded-lg border text-xs ${
                        isCurrent
                          ? 'bg-white/10 text-white border-white/20 hover:bg-white/20'
                          : 'bg-[#F8F9FA] text-[#1E1E24] border-[#E2E4E8] hover:border-neutral-400'
                      }`}
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                    </button>
                  )}
                  {isCurrent ? (
                    <div className="flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#FF6B35]/20 text-[#FF6B35] text-xs font-bold">
                      <UserCheck className="w-3.5 h-3.5" />
                      <span>Active</span>
                    </div>
                  ) : (
                    <>
                      <button
                        type="button"
                        className="text-xs font-semibold text-[#6B6B75] bg-[#F8F9FA] border border-[#E2E4E8] px-3 py-1.5 rounded-lg hover:text-[#1E1E24]"
                      >
                        Switch
                      </button>
                      {onDeleteStaff && s.role !== 'ADMIN' && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            if (window.confirm(`Remove ${s.name} from staff list?`)) {
                              onDeleteStaff(s.id);
                            }
                          }}
                          title="Delete Staff"
                          className="p-1.5 rounded-lg text-red-500 hover:bg-red-50 border border-transparent hover:border-red-200"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {activeTab === 'ATTENDANCE' && (
        <div className="space-y-4">
          {/* Date Selector & Quick Summary Card */}
          <div className="bg-white rounded-2xl border border-[#E2E4E8] p-4 shadow-xs">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-3">
              <div>
                <label className="block text-[11px] font-semibold text-[#6B6B75] mb-1">
                  Select Attendance Date
                </label>
                <input
                  type="date"
                  value={selectedDate}
                  onChange={(e) => e.target.value && setSelectedDate(e.target.value)}
                  className="px-3 py-2 bg-[#F8F9FA] border border-[#E2E4E8] rounded-xl text-xs font-bold text-[#1E1E24] focus:outline-hidden focus:border-[#1E1E24]"
                />
              </div>

              <button
                type="button"
                onClick={markAllPresent}
                className="py-2 px-3.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold transition-all self-start sm:self-end"
              >
                ✓ Mark All Present
              </button>
            </div>

            <div className="grid grid-cols-3 gap-2 pt-2 border-t border-[#E2E4E8]/70 text-center">
              <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-2">
                <span className="text-[11px] text-emerald-700 font-semibold block">Present</span>
                <span className="text-base font-bold text-emerald-900">{presentCount}</span>
              </div>
              <div className="bg-amber-50 border border-amber-200 rounded-xl p-2">
                <span className="text-[11px] text-amber-700 font-semibold block">Half Day</span>
                <span className="text-base font-bold text-amber-900">{halfDayCount}</span>
              </div>
              <div className="bg-red-50 border border-red-200 rounded-xl p-2">
                <span className="text-[11px] text-red-700 font-semibold block">Absent</span>
                <span className="text-base font-bold text-red-900">{absentCount}</span>
              </div>
            </div>
          </div>

          {/* Staff Attendance List */}
          <div className="space-y-2.5">
            {staffList.map((s) => {
              const status = dayRecord[s.id];
              const roleMeta = ROLE_OPTIONS.find((r) => r.value === s.role) || ROLE_OPTIONS[0];
              const mStats = monthlyStats[s.id] || { present: 0, halfDay: 0, absent: 0 };

              return (
                <div
                  key={s.id}
                  className="bg-white rounded-2xl border border-[#E2E4E8] p-3.5 shadow-2xs space-y-2.5"
                >
                  <div className="flex items-center justify-between">
                    <div>
                      <div className="flex items-center gap-2">
                        <h4 className="font-bold text-sm text-[#1E1E24]">{s.name}</h4>
                        <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${roleMeta.badgeClass}`}>
                          {roleMeta.label}
                        </span>
                      </div>
                      <p className="text-[11px] text-[#6B6B75] mt-0.5">
                        Month ({selectedMonthPrefix}): <strong className="text-emerald-700">{mStats.present}P</strong> • <strong className="text-amber-700">{mStats.halfDay}H</strong> • <strong className="text-red-700">{mStats.absent}A</strong>
                      </p>
                    </div>
                  </div>

                  <div className="grid grid-cols-3 gap-2">
                    <button
                      type="button"
                      onClick={() => handleMarkAttendance(s.id, 'PRESENT')}
                      className={`py-2 rounded-xl text-xs font-bold border flex items-center justify-center gap-1 transition-all ${
                        status === 'PRESENT'
                          ? 'bg-emerald-600 text-white border-emerald-600 shadow-2xs'
                          : 'bg-[#F8F9FA] text-[#6B6B75] border-[#E2E4E8] hover:border-emerald-400'
                      }`}
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>Present</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleMarkAttendance(s.id, 'HALF_DAY')}
                      className={`py-2 rounded-xl text-xs font-bold border flex items-center justify-center gap-1 transition-all ${
                        status === 'HALF_DAY'
                          ? 'bg-amber-500 text-white border-amber-500 shadow-2xs'
                          : 'bg-[#F8F9FA] text-[#6B6B75] border-[#E2E4E8] hover:border-amber-400'
                      }`}
                    >
                      <Clock className="w-3.5 h-3.5" />
                      <span>Half Day</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleMarkAttendance(s.id, 'ABSENT')}
                      className={`py-2 rounded-xl text-xs font-bold border flex items-center justify-center gap-1 transition-all ${
                        status === 'ABSENT'
                          ? 'bg-red-600 text-white border-red-600 shadow-2xs'
                          : 'bg-[#F8F9FA] text-[#6B6B75] border-[#E2E4E8] hover:border-red-400'
                      }`}
                    >
                      <XCircle className="w-3.5 h-3.5" />
                      <span>Absent</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {activeTab === 'KHATA' && (
        /* KHATA & CASH ADVANCE TAB */
        <div className="space-y-4">
          <div className="bg-white rounded-2xl border border-[#E2E4E8] p-4 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <label className="block text-[11px] font-semibold text-[#6B6B75] mb-1">
                Select Month
              </label>
              <input
                type="month"
                value={khataMonth}
                onChange={(e) => e.target.value && setKhataMonth(e.target.value)}
                className="px-3 py-2 bg-[#F8F9FA] border border-[#E2E4E8] rounded-xl text-xs font-bold text-[#1E1E24]"
              />
            </div>

            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => {
                  setKhataType('ADVANCE');
                  setKhataStaffId(staffList[0]?.id || 1);
                  setKhataDate(getTodayDateStr());
                  setShowKhataModal(true);
                }}
                className="py-2 px-3 bg-[#1E1E24] hover:bg-black text-white rounded-xl text-xs font-bold flex items-center gap-1"
              >
                <Wallet className="w-3.5 h-3.5 text-[#FF6B35]" />
                <span>+ Cash Advance</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setKhataType('FOOD');
                  setKhataStaffId(staffList[0]?.id || 1);
                  setKhataDate(getTodayDateStr());
                  setShowKhataModal(true);
                }}
                className="py-2 px-3 bg-[#FF6B35] hover:bg-[#e85a26] text-white rounded-xl text-xs font-bold flex items-center gap-1"
              >
                <Utensils className="w-3.5 h-3.5" />
                <span>+ Food Entry</span>
              </button>
            </div>
          </div>

          <div className="space-y-3">
            {staffList.map((s) => {
              const summary = monthKhataSummary[s.id] || { foodTotal: 0, advanceTotal: 0, grandTotal: 0, entries: [] };
              const roleMeta = ROLE_OPTIONS.find((r) => r.value === s.role) || ROLE_OPTIONS[0];
              const isExpanded = expandedStaffId === s.id;

              return (
                <div key={s.id} className="bg-white rounded-2xl border border-[#E2E4E8] p-4 shadow-2xs">
                  <div
                    onClick={() => setExpandedStaffId(isExpanded ? null : s.id)}
                    className="flex items-center justify-between cursor-pointer"
                  >
                    <div>
                      <div className="flex items-center gap-2">
                        <h4 className="font-bold text-sm text-[#1E1E24]">{s.name}</h4>
                        <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${roleMeta.badgeClass}`}>
                          {roleMeta.label}
                        </span>
                      </div>
                      <p className="text-[11px] text-[#6B6B75] mt-1">
                        Food: <strong className="text-orange-700">₹{formatPrice(summary.foodTotal)}</strong> • Advance: <strong className="text-blue-700">₹{formatPrice(summary.advanceTotal)}</strong>
                      </p>
                    </div>

                    <div className="text-right">
                      <span className="text-[10px] text-[#6B6B75] block">Total Hisab</span>
                      <span className="text-base font-extrabold text-[#1E1E24]">
                        ₹{formatPrice(summary.grandTotal)}
                      </span>
                    </div>
                  </div>

                  {/* Quick action buttons per staff */}
                  <div className="flex items-center gap-2 mt-3 pt-2.5 border-t border-[#E2E4E8]/70">
                    <button
                      type="button"
                      onClick={() => {
                        setKhataStaffId(s.id);
                        setKhataType('ADVANCE');
                        setKhataDate(getTodayDateStr());
                        setShowKhataModal(true);
                      }}
                      className="text-[11px] font-bold px-2.5 py-1.5 rounded-lg bg-blue-50 text-blue-700 border border-blue-200 hover:bg-blue-100"
                    >
                      + Advance
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setKhataStaffId(s.id);
                        setKhataType('FOOD');
                        setKhataDate(getTodayDateStr());
                        setShowKhataModal(true);
                      }}
                      className="text-[11px] font-bold px-2.5 py-1.5 rounded-lg bg-orange-50 text-orange-700 border border-orange-200 hover:bg-orange-100"
                    >
                      + Food
                    </button>
                    <button
                      type="button"
                      onClick={() => setExpandedStaffId(isExpanded ? null : s.id)}
                      className="ml-auto text-[11px] font-semibold text-[#6B6B75] hover:text-[#1E1E24]"
                    >
                      {isExpanded ? 'Hide Details ▲' : `View Entries (${summary.entries.length}) ▼`}
                    </button>
                  </div>

                  {isExpanded && (
                    <div className="mt-3 pt-2.5 border-t border-[#E2E4E8] space-y-2">
                      {summary.entries.length === 0 ? (
                        <p className="text-xs text-[#6B6B75] text-center py-2">
                          No food or advance recorded for {khataMonth}.
                        </p>
                      ) : (
                        <>
                          {summary.entries.map((entry) => (
                            <div
                              key={entry.id}
                              className="flex items-center justify-between text-xs bg-[#F8F9FA] p-2.5 rounded-xl border border-[#E2E4E8]"
                            >
                              <div>
                                <div className="flex items-center gap-1.5">
                                  <span
                                    className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${
                                      entry.type === 'FOOD'
                                        ? 'bg-orange-100 text-orange-800'
                                        : 'bg-blue-100 text-blue-800'
                                    }`}
                                  >
                                    {entry.type === 'FOOD' ? 'FOOD' : 'ADVANCE'}
                                  </span>
                                  <span className="font-semibold text-[#1E1E24]">{entry.description}</span>
                                </div>
                                <span className="text-[10px] text-[#6B6B75] block mt-0.5">{entry.dateStr}</span>
                              </div>

                              <div className="flex items-center gap-2">
                                <span className="font-bold text-[#1E1E24]">₹{formatPrice(entry.amount)}</span>
                                <button
                                  type="button"
                                  onClick={async () => {
                                    if (!(await authController.requirePermission('khata.delete', 'deleting a khata entry'))) return;
                                    if (!(await allowChangeOn(entry.dateStr, 'deleting a khata entry'))) return;
                                    deleteStaffKhataEntry(entry.id);
                                    setKhataEntries(loadStaffKhata());
                                  }}
                                  className="text-red-500 hover:text-red-700 p-1"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>
                          ))}

                          <button
                            type="button"
                            onClick={async () => {
                              if (!(await authController.requirePermission('khata.delete', 'clearing khata entries'))) return;
                              const closedDay = summary.entries.map((x) => x.dateStr).find((d) => isDayClosed(d));
                              if (closedDay && !(await allowChangeOn(closedDay, 'clearing khata entries'))) return;
                              if (window.confirm(`Settle & clear all ${khataMonth} Khata entries for ${s.name}?`)) {
                                clearStaffMonthKhata(s.id, khataMonth);
                                setKhataEntries(loadStaffKhata());
                              }
                            }}
                            className="w-full py-2 mt-1 rounded-xl border border-emerald-300 bg-emerald-50 text-emerald-800 text-xs font-bold hover:bg-emerald-100"
                          >
                            ✓ Settle / Clear {khataMonth} Hisab (₹{formatPrice(summary.grandTotal)})
                          </button>
                        </>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {activeTab === 'SALARY' && (
        /* SALARY CALCULATION TAB (AS PER JOINING DATE + ATTENDANCE - FOOD/ADVANCE) */
        <div className="space-y-4">
          <div className="bg-white rounded-2xl border border-[#E2E4E8] p-4 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <label className="block text-[11px] font-semibold text-[#6B6B75] mb-1">
                Salary Month
              </label>
              <input
                type="month"
                value={salaryMonth}
                onChange={(e) => e.target.value && setSalaryMonth(e.target.value)}
                className="px-3 py-2 bg-[#F8F9FA] border border-[#E2E4E8] rounded-xl text-xs font-bold text-[#1E1E24]"
              />
            </div>
            <p className="text-[11px] text-[#6B6B75] max-w-xs">
              Calculates payable days from <strong>Date of Joining</strong> + <strong>Attendance</strong>, minus <strong>Food &amp; Advance</strong>.
            </p>
          </div>

          <div className="space-y-3">
            {staffList.map((s) => {
              const roleMeta = ROLE_OPTIONS.find((r) => r.value === s.role) || ROLE_OPTIONS[0];
              const baseSalary = Number(s.monthlySalary) || 0;
              const [yrStr, moStr] = salaryMonth.split('-');
              const yr = parseInt(yrStr, 10);
              const mo = parseInt(moStr, 10);
              const daysInMonth = new Date(yr, mo, 0).getDate();
              const monthStartStr = `${salaryMonth}-01`;
              const monthEndStr = `${salaryMonth}-${String(daysInMonth).padStart(2, '0')}`;

              // Effective start date based on Joining Date
              const joinStr = s.joiningDate || monthStartStr;
              const notJoinedYet = joinStr > monthEndStr;
              let eligibleDays = daysInMonth;
              if (notJoinedYet) {
                eligibleDays = 0;
              } else if (joinStr > monthStartStr && joinStr <= monthEndStr) {
                const joinDay = parseInt(joinStr.slice(8, 10), 10) || 1;
                eligibleDays = Math.max(0, daysInMonth - joinDay + 1);
              }

              // Count Attendance within eligible days of salaryMonth
              let presentDays = 0;
              let halfDays = 0;
              let absentDays = 0;
              for (const [dKey, dMap] of Object.entries(attendance)) {
                if (!dKey.startsWith(salaryMonth)) continue;
                if (dKey < joinStr) continue;
                const st = dMap[s.id];
                if (st === 'PRESENT') presentDays += 1;
                else if (st === 'HALF_DAY') halfDays += 1;
                else if (st === 'ABSENT') absentDays += 1;
              }

              const markedTotal = presentDays + halfDays + absentDays;
              // If attendance was marked, use exact worked units (Present=1, Half=0.5); otherwise prorate by eligible days since joining
              const workedUnits = markedTotal > 0
                ? presentDays + halfDays * 0.5
                : eligibleDays;

              const perDayRate = daysInMonth > 0 ? baseSalary / daysInMonth : 0;
              const earnedSalary = notJoinedYet ? 0 : Math.round(perDayRate * workedUnits);

              // Food & Advance deductions for salaryMonth
              let foodDed = 0;
              let advDed = 0;
              for (const e of khataEntries) {
                if (e.staffId === s.id && e.dateStr.startsWith(salaryMonth)) {
                  if (e.type === 'FOOD') foodDed += e.amount;
                  else advDed += e.amount;
                }
              }
              const totalDeduction = foodDed + advDed;
              const netPayable = Math.max(0, earnedSalary - totalDeduction);
              const paidRec = salaryPayments.find((p) => p.staffId === s.id && p.month === salaryMonth);

              return (
                <div key={s.id} className="bg-white rounded-2xl border border-[#E2E4E8] p-4 shadow-2xs space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <h4 className="font-bold text-sm text-[#1E1E24]">{s.name}</h4>
                        <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${roleMeta.badgeClass}`}>
                          {roleMeta.label}
                        </span>
                      </div>
                      <p className="text-[11px] text-[#6B6B75] mt-1">
                        Joined: <strong>{s.joiningDate || 'Not Set'}</strong> • Base: <strong>₹{formatPrice(baseSalary)}/mo</strong>
                      </p>
                    </div>

                    {onUpdateStaff && (
                      <button
                        type="button"
                        onClick={() => {
                          setEditingStaff(s);
                          setEditJoiningDate(s.joiningDate || getTodayDateStr());
                          setEditMonthlySalary(s.monthlySalary ? String(s.monthlySalary) : '');
                        }}
                        className="text-[11px] font-bold px-2.5 py-1 rounded-lg bg-[#F8F9FA] border border-[#E2E4E8] text-[#1E1E24] flex items-center gap-1"
                      >
                        <Edit3 className="w-3 h-3" />
                        <span>Edit</span>
                      </button>
                    )}
                  </div>

                  {baseSalary <= 0 ? (
                    <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-800 flex items-center justify-between">
                      <span>Set Monthly Salary &amp; Joining Date to calculate salary.</span>
                      {onUpdateStaff && (
                        <button
                          type="button"
                          onClick={() => {
                            setEditingStaff(s);
                            setEditJoiningDate(s.joiningDate || getTodayDateStr());
                            setEditMonthlySalary('');
                          }}
                          className="px-2.5 py-1 bg-amber-600 text-white rounded-lg font-bold text-[11px]"
                        >
                          + Set Now
                        </button>
                      )}
                    </div>
                  ) : notJoinedYet ? (
                    <div className="p-3 rounded-xl bg-[#F8F9FA] border border-[#E2E4E8] text-xs text-[#6B6B75]">
                      Joining date ({s.joiningDate}) is after {salaryMonth}.
                    </div>
                  ) : (
                    <>
                      <div className="grid grid-cols-3 gap-2 bg-[#F8F9FA] p-2.5 rounded-xl border border-[#E2E4E8] text-center">
                        <div>
                          <span className="text-[10px] text-[#6B6B75] block">Worked / Eligible</span>
                          <span className="text-xs font-extrabold text-[#1E1E24]">
                            {workedUnits} / {eligibleDays}d
                          </span>
                          <span className="text-[9px] text-[#6B6B75] block">
                            ({presentDays}P {halfDays}H {absentDays}A)
                          </span>
                        </div>
                        <div>
                          <span className="text-[10px] text-[#6B6B75] block">Earned Salary</span>
                          <span className="text-xs font-extrabold text-emerald-700">
                            ₹{formatPrice(earnedSalary)}
                          </span>
                          <span className="text-[9px] text-[#6B6B75] block">
                            ₹{Math.round(perDayRate)}/day
                          </span>
                        </div>
                        <div>
                          <span className="text-[10px] text-[#6B6B75] block">Food + Adv Cut</span>
                          <span className="text-xs font-extrabold text-red-600">
                            -₹{formatPrice(totalDeduction)}
                          </span>
                          <span className="text-[9px] text-[#6B6B75] block">
                            F:₹{Math.round(foodDed)} A:₹{Math.round(advDed)}
                          </span>
                        </div>
                      </div>

                      <div className="flex items-center justify-between pt-1">
                        <div>
                          <span className="text-[10px] text-[#6B6B75] block">Net Payable Salary</span>
                          <span className="text-lg font-extrabold text-[#1E1E24]">
                            ₹{formatPrice(netPayable)}
                          </span>
                        </div>

                        {paidRec ? (
                          <div className="flex items-center gap-2">
                            <span className="px-3 py-1.5 rounded-xl bg-emerald-100 text-emerald-800 text-xs font-bold">
                              ✓ Paid ₹{formatPrice(paidRec.netPaid)} ({paidRec.paidDate})
                            </span>
                            <button
                              type="button"
                              onClick={async () => {
                                if (!(await authController.requirePermission('salary.manage', 'undoing a salary payment'))) return;
                                if (!(await allowChangeOn(paidRec.paidDate, 'undoing a salary payment'))) return;
                                const updated = salaryPayments.filter((p) => p.id !== paidRec.id);
                                setSalaryPayments(updated);
                                saveSalaryPayments(updated);
                              }}
                              className="text-[11px] text-red-500 underline"
                            >
                              Undo
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={async () => {
                              if (!(await authController.requirePermission('salary.manage', 'salary payments'))) return;
                              if (!(await allowChangeOn(getTodayDateStr(), 'a salary payment'))) return;
                              if (window.confirm(`Mark ₹${formatPrice(netPayable)} salary PAID to ${s.name} for ${salaryMonth}?`)) {
                                const rec: SalaryPaymentRecord = {
                                  id: `sal_${Date.now()}_${s.id}`,
                                  staffId: s.id,
                                  month: salaryMonth,
                                  netPaid: netPayable,
                                  paidDate: getTodayDateStr()
                                };
                                const updated = [rec, ...salaryPayments.filter((p) => !(p.staffId === s.id && p.month === salaryMonth))];
                                setSalaryPayments(updated);
                                saveSalaryPayments(updated);
                              }
                            }}
                            className="py-2 px-3.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-2xs"
                          >
                            ✓ Mark Paid (₹{formatPrice(netPayable)})
                          </button>
                        )}
                      </div>
                    </>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Add Khata / Advance Modal */}
      {showKhataModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
          <div className="bg-white rounded-2xl max-w-sm w-full shadow-2xl overflow-hidden">
            <div className="p-4 border-b border-[#E2E4E8] flex items-center justify-between">
              <h3 className="font-bold text-[#1E1E24] text-base">
                {khataType === 'ADVANCE' ? 'Add Cash Advance' : 'Add Staff Food Entry'}
              </h3>
              <button type="button" onClick={() => setShowKhataModal(false)} className="text-neutral-400 hover:text-neutral-700">
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleAddKhataSubmit} className="p-4 space-y-3">
              <div>
                <label className="block text-xs font-semibold text-[#1E1E24] mb-1">Staff / Worker</label>
                <select
                  value={khataStaffId}
                  onChange={(e) => setKhataStaffId(Number(e.target.value))}
                  className="w-full px-3 py-2 bg-[#F8F9FA] border border-[#E2E4E8] rounded-xl text-sm font-bold text-[#1E1E24]"
                >
                  {staffList.map((st) => (
                    <option key={st.id} value={st.id}>{st.name} ({getRoleLabel(st.role)})</option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setKhataType('ADVANCE')}
                  className={`py-2 rounded-xl text-xs font-bold border ${khataType === 'ADVANCE' ? 'bg-[#1E1E24] text-white border-[#1E1E24]' : 'bg-[#F8F9FA] text-[#6B6B75] border-[#E2E4E8]'}`}
                >
                  Cash Advance
                </button>
                <button
                  type="button"
                  onClick={() => setKhataType('FOOD')}
                  className={`py-2 rounded-xl text-xs font-bold border ${khataType === 'FOOD' ? 'bg-[#FF6B35] text-white border-[#FF6B35]' : 'bg-[#F8F9FA] text-[#6B6B75] border-[#E2E4E8]'}`}
                >
                  Staff Food
                </button>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#1E1E24] mb-1">Amount (₹)</label>
                <input
                  type="number"
                  step="any"
                  required
                  value={khataAmount}
                  onChange={(e) => setKhataAmount(e.target.value)}
                  placeholder="e.g. 500"
                  className="w-full px-3 py-2 bg-[#F8F9FA] border border-[#E2E4E8] rounded-xl text-sm font-bold text-[#1E1E24]"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#1E1E24] mb-1">Date</label>
                <input
                  type="date"
                  value={khataDate}
                  onChange={(e) => e.target.value && setKhataDate(e.target.value)}
                  className="w-full px-3 py-2 bg-[#F8F9FA] border border-[#E2E4E8] rounded-xl text-xs font-bold text-[#1E1E24]"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#1E1E24] mb-1">Note / Items (Optional)</label>
                <input
                  type="text"
                  value={khataNote}
                  onChange={(e) => setKhataNote(e.target.value)}
                  placeholder={khataType === 'ADVANCE' ? 'e.g. Mid-month salary advance' : 'e.g. 1 Chicken Roll + Cold Drink'}
                  className="w-full px-3 py-2 bg-[#F8F9FA] border border-[#E2E4E8] rounded-xl text-xs text-[#1E1E24]"
                />
              </div>

              <div className="pt-2 flex gap-2">
                <button type="button" onClick={() => setShowKhataModal(false)} className="flex-1 py-2.5 rounded-xl border border-[#E2E4E8] text-xs font-semibold text-[#6B6B75]">
                  Cancel
                </button>
                <button type="submit" className="flex-1 py-2.5 rounded-xl bg-[#1E1E24] text-white text-xs font-bold">
                  Save Entry
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit Staff Joining Date & Salary Modal */}
      {editingStaff && onUpdateStaff && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
          <div className="bg-white rounded-2xl max-w-sm w-full shadow-2xl overflow-hidden">
            <div className="p-4 border-b border-[#E2E4E8] flex items-center justify-between">
              <h3 className="font-bold text-[#1E1E24] text-base">
                {editingStaff.name} — Joining &amp; Salary
              </h3>
              <button type="button" onClick={() => setEditingStaff(null)} className="text-neutral-400 hover:text-neutral-700">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const sal = parseFloat(editMonthlySalary);
                onUpdateStaff({
                  ...editingStaff,
                  joiningDate: editJoiningDate || undefined,
                  monthlySalary: !isNaN(sal) && sal > 0 ? sal : 0
                });
                setEditingStaff(null);
              }}
              className="p-4 space-y-3"
            >
              <div>
                <label className="block text-xs font-semibold text-[#1E1E24] mb-1">Date of Joining</label>
                <input
                  type="date"
                  value={editJoiningDate}
                  onChange={(e) => setEditJoiningDate(e.target.value)}
                  className="w-full px-3 py-2 bg-[#F8F9FA] border border-[#E2E4E8] rounded-xl text-xs font-bold text-[#1E1E24]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#1E1E24] mb-1">Monthly Salary (₹)</label>
                <input
                  type="number"
                  step="any"
                  value={editMonthlySalary}
                  onChange={(e) => setEditMonthlySalary(e.target.value)}
                  placeholder="e.g. 12000"
                  className="w-full px-3 py-2 bg-[#F8F9FA] border border-[#E2E4E8] rounded-xl text-sm font-bold text-[#1E1E24]"
                />
              </div>
              <div className="pt-2 flex gap-2">
                <button type="button" onClick={() => setEditingStaff(null)} className="flex-1 py-2.5 rounded-xl border border-[#E2E4E8] text-xs font-semibold text-[#6B6B75]">
                  Cancel
                </button>
                <button type="submit" className="flex-1 py-2.5 rounded-xl bg-[#1E1E24] text-white text-xs font-bold">
                  Save Details
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Add Staff Modal */}
      {showAddDialog && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
          <div className="bg-white rounded-2xl max-w-sm w-full shadow-2xl overflow-hidden animate-in fade-in zoom-in-95 duration-200">
            <div className="p-4 border-b border-[#E2E4E8] flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Users className="w-4 h-4 text-[#FF6B35]" />
                <h3 className="font-bold text-[#1E1E24] text-base">Add Staff / Worker</h3>
              </div>
              <button
                type="button"
                onClick={() => setShowAddDialog(false)}
                className="text-neutral-400 hover:text-neutral-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveStaff} className="p-4 space-y-3.5">
              {error && (
                <p className="text-xs text-red-600 bg-red-50 p-2 rounded-lg border border-red-200">
                  {error}
                </p>
              )}

              <div>
                <label className="block text-xs font-semibold text-[#1E1E24] mb-1">
                  Full Name
                </label>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Harish / Imran"
                  className="w-full px-3 py-2 bg-[#F8F9FA] border border-[#E2E4E8] rounded-xl text-sm text-[#1E1E24] focus:outline-hidden focus:border-[#1E1E24]"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#1E1E24] mb-1">
                  Designation / Role
                </label>
                <div className="grid grid-cols-2 gap-2">
                  {ROLE_OPTIONS.map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => setRole(opt.value)}
                      className={`py-2 px-2.5 rounded-xl text-xs font-bold border transition-colors ${
                        role === opt.value
                          ? 'bg-[#1E1E24] text-white border-[#1E1E24]'
                          : 'bg-[#F8F9FA] text-[#6B6B75] border-[#E2E4E8] hover:border-neutral-400'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#1E1E24] mb-1">
                  Login PIN <span className="text-[#6B6B75] font-normal">(Optional for workers, default 0000)</span>
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-[#6B6B75] absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="password"
                    maxLength={6}
                    value={pin}
                    onChange={(e) => setPin(e.target.value)}
                    placeholder="4-digit PIN (optional)"
                    className="w-full pl-9 pr-3 py-2 bg-[#F8F9FA] border border-[#E2E4E8] rounded-xl text-sm text-[#1E1E24] focus:outline-hidden focus:border-[#1E1E24]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-xs font-semibold text-[#1E1E24] mb-1">Date of Joining</label>
                  <input
                    type="date"
                    value={joiningDate}
                    onChange={(e) => setJoiningDate(e.target.value)}
                    className="w-full px-3 py-2 bg-[#F8F9FA] border border-[#E2E4E8] rounded-xl text-xs font-bold text-[#1E1E24]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#1E1E24] mb-1">Monthly Salary (₹)</label>
                  <input
                    type="number"
                    step="any"
                    value={monthlySalary}
                    onChange={(e) => setMonthlySalary(e.target.value)}
                    placeholder="e.g. 12000"
                    className="w-full px-3 py-2 bg-[#F8F9FA] border border-[#E2E4E8] rounded-xl text-xs font-bold text-[#1E1E24]"
                  />
                </div>
              </div>

              <div className="pt-2 flex gap-2">
                <button
                  type="button"
                  onClick={() => setShowAddDialog(false)}
                  className="flex-1 py-2.5 rounded-xl border border-[#E2E4E8] text-xs font-semibold text-[#6B6B75] hover:bg-neutral-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="flex-1 py-2.5 rounded-xl bg-[#1E1E24] text-white text-xs font-bold hover:bg-black"
                >
                  Save Staff
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
