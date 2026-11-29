import React, { useState, useMemo } from 'react';
import { Staff, StaffRole } from '../types';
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
  XCircle
} from 'lucide-react';

interface StaffScreenProps {
  staffList: Staff[];
  currentStaff: Staff;
  onSwitchStaff: (staff: Staff) => void;
  onAddStaff: (name: string, pin: string, role: StaffRole) => void;
}

export type AttendanceStatus = 'PRESENT' | 'HALF_DAY' | 'ABSENT';

// Record structure: { "2026-11-30": { 1: "PRESENT", 4: "HALF_DAY" } }
type AttendanceMap = Record<string, Record<number, AttendanceStatus>>;

const ATTENDANCE_STORAGE_KEY = 'mezbaan_staff_attendance';

function loadAttendance(): AttendanceMap {
  try {
    const raw = localStorage.getItem(ATTENDANCE_STORAGE_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function saveAttendance(data: AttendanceMap): void {
  localStorage.setItem(ATTENDANCE_STORAGE_KEY, JSON.stringify(data));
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

function getTodayDateString(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export const StaffScreen: React.FC<StaffScreenProps> = ({
  staffList,
  currentStaff,
  onSwitchStaff,
  onAddStaff
}) => {
  const [activeTab, setActiveTab] = useState<'ACCOUNTS' | 'ATTENDANCE'>('ACCOUNTS');
  const [showAddDialog, setShowAddDialog] = useState(false);
  const [name, setName] = useState('');
  const [pin, setPin] = useState('');
  const [role, setRole] = useState<StaffRole>('CASHIER');
  const [error, setError] = useState<string | null>(null);

  const [selectedDate, setSelectedDate] = useState<string>(() => getTodayDateString());
  const [attendance, setAttendance] = useState<AttendanceMap>(() => loadAttendance());

  const handleSaveStaff = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setError('Please provide a staff/worker name');
      return;
    }
    const finalPin = pin.trim() || '0000';

    onAddStaff(name.trim(), finalPin, role);
    setShowAddDialog(false);
    setName('');
    setPin('');
    setRole('CASHIER');
    setError(null);
  };

  const handleMarkAttendance = (staffId: number, status: AttendanceStatus) => {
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

  const markAllPresent = () => {
    setAttendance((prev) => {
      const dayRecords: Record<number, AttendanceStatus> = {};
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

  const selectedMonthPrefix = selectedDate.slice(0, 7); // "YYYY-MM"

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

  const dayRecord = attendance[selectedDate] || {};
  const presentCount = Object.values(dayRecord).filter((v) => v === 'PRESENT').length;
  const halfDayCount = Object.values(dayRecord).filter((v) => v === 'HALF_DAY').length;
  const absentCount = Object.values(dayRecord).filter((v) => v === 'ABSENT').length;

  return (
    <div className="flex-1 overflow-y-auto p-4 max-w-2xl mx-auto w-full pb-safe-nav">
      {/* Header */}
      <div className="flex items-center justify-between mb-3">
        <div>
          <h2 className="text-xl font-bold text-[#1E1E24]">Staff & Attendance</h2>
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
      <div className="grid grid-cols-2 gap-1.5 bg-[#F4F5F7] p-1 rounded-xl border border-[#E2E4E8] mb-4">
        <button
          type="button"
          onClick={() => setActiveTab('ACCOUNTS')}
          className={`py-2 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition-all ${
            activeTab === 'ACCOUNTS'
              ? 'bg-[#1E1E24] text-white shadow-2xs'
              : 'text-[#6B6B75] hover:text-[#1E1E24]'
          }`}
        >
          <Users className="w-3.5 h-3.5" />
          <span>Staff Accounts ({staffList.length})</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('ATTENDANCE')}
          className={`py-2 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition-all ${
            activeTab === 'ATTENDANCE'
              ? 'bg-[#1E1E24] text-white shadow-2xs'
              : 'text-[#6B6B75] hover:text-[#1E1E24]'
          }`}
        >
          <Calendar className="w-3.5 h-3.5" />
          <span>Date-Wise Attendance</span>
        </button>
      </div>

      {activeTab === 'ACCOUNTS' ? (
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
                      Designation: {roleMeta.label}
                    </span>
                  </div>
                </div>

                {isCurrent ? (
                  <div className="flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#FF6B35]/20 text-[#FF6B35] text-xs font-bold shrink-0">
                    <UserCheck className="w-3.5 h-3.5" />
                    <span>Active</span>
                  </div>
                ) : (
                  <button
                    type="button"
                    className="text-xs font-semibold text-[#6B6B75] bg-[#F8F9FA] border border-[#E2E4E8] px-3 py-1.5 rounded-lg hover:text-[#1E1E24] shrink-0"
                  >
                    Switch
                  </button>
                )}
              </div>
            );
          })}
        </div>
      ) : (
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

          {/* Staff Attendance List for Selected Date */}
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
