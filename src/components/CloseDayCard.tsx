// Phase 4e: "Close day" card (top of Sales → Sales & Bills). Existing card styles.
import React, { useMemo, useState } from 'react';
import { formatPrice } from '../utils/format';
import { authController } from '../auth/authController';
import { toDateKey } from '../finance/profit';
import {
  cashBreakdown, closeDay, closingFor, expectedCash, loadClosings, reopenDay, suggestedOpening, NOTE_REQUIRED_ABOVE
} from '../closing/dailyClosing';

const Line = ({ label, value, sign }: { label: string; value: number; sign: '+' | '−' | '' }) =>
  value === 0 && sign !== '' ? null : (
    <div className="flex items-center justify-between text-[11px]">
      <span className="text-[#6B6B75]">{sign && `${sign} `}{label}</span>
      <span className="font-bold text-[#1E1E24]">₹{formatPrice(value)}</span>
    </div>
  );

export const CloseDayCard: React.FC<{ onChanged?: () => void }> = ({ onChanged }) => {
  const today = toDateKey(Date.now());
  const [day, setDay] = useState(today);
  const [tick, setTick] = useState(0);
  const all = useMemo(() => loadClosings(), [tick]);
  const closing = closingFor(day, all);
  const closed = closing?.status === 'closed';
  const opening = suggestedOpening(day, all);
  const [openingText, setOpeningText] = useState('');
  const [countedText, setCountedText] = useState('');
  const [note, setNote] = useState('');
  const [reopenReason, setReopenReason] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [showHistory, setShowHistory] = useState(false);

  const openingCash = openingText !== '' ? parseFloat(openingText) : opening.amount ?? NaN;
  const b = useMemo(() => cashBreakdown(day), [day, tick]);
  const expected = Number.isFinite(openingCash) ? expectedCash(openingCash, b) : null;
  const counted = countedText === '' ? null : parseFloat(countedText);
  const diff = expected !== null && counted !== null && Number.isFinite(counted) ? counted - expected : null;
  const canClose = authController.can('day.close');

  const refresh = () => {
    setTick((t) => t + 1);
    onChanged?.();
  };

  const submitClose = async () => {
    setMsg(null);
    if (!(await authController.requirePermission('day.close', 'closing the day'))) return;
    const r = closeDay({ dateKey: day, openingCash, countedCash: counted ?? NaN, note });
    if (!r.ok) return setMsg({ ok: false, text: r.error });
    setMsg({ ok: true, text: `✅ ${day} closed.` });
    setCountedText('');
    setNote('');
    refresh();
  };

  const submitReopen = async () => {
    setMsg(null);
    if (!(await authController.requirePermission('day.reopen', `reopening ${day}`))) return;
    const r = reopenDay(day, reopenReason);
    if (!r.ok) return setMsg({ ok: false, text: r.error });
    setMsg({ ok: true, text: `${day} reopened.` });
    setReopenReason('');
    refresh();
  };

  const field = 'w-full px-3 py-2 bg-[#F8F9FA] border border-[#E2E4E8] rounded-xl text-xs font-bold text-[#1E1E24]';

  return (
    <div className="bg-white rounded-2xl border border-[#E2E4E8] p-4 shadow-xs mb-4 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div>
          <span className="text-[11px] font-bold uppercase tracking-wider text-[#6B6B75]">Close day</span>
          <div className="text-sm font-bold text-[#1E1E24]">
            {closed ? `Closed by ${closing!.closedBy}` : closing?.status === 'reopened' ? `Reopened by ${closing.reopenedBy}` : 'Open'}
          </div>
        </div>
        <input type="date" value={day} max={today} onChange={(e) => {
            if (!e.target.value) return;
            setDay(e.target.value);
            setMsg(null);
          }} className="px-2 py-1 bg-[#F8F9FA] border border-[#E2E4E8] rounded-lg text-[11px] font-bold text-[#1E1E24]" />
      </div>

      {closed ? (
        <div className="space-y-1.5">
          <Line label="Expected cash" value={closing!.expectedCash} sign="" />
          <Line label="Counted cash" value={closing!.countedCash} sign="" />
          <div className="flex items-center justify-between text-[11px]">
            <span className="text-[#6B6B75]">Difference</span>
            <span className={`font-extrabold ${closing!.difference < 0 ? 'text-red-600' : closing!.difference > 0 ? 'text-amber-700' : 'text-emerald-700'}`}>
              {closing!.difference > 0 ? '+' : closing!.difference < 0 ? '−' : ''}₹{formatPrice(Math.abs(closing!.difference))}
            </span>
          </div>
          {closing!.note && <p className="text-[11px] text-[#6B6B75]">Note: {closing!.note}</p>}
          {closing!.afterCloseSales.length > 0 && (
            <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-xl p-2">
              Sold after closing (Admin approved): {closing!.afterCloseSales.join(', ')}
            </p>
          )}
          <p className="text-[10px] text-[#6B6B75]">Changes dated on this day need an Admin PIN.</p>
          {authController.can('day.reopen') && (
            <div className="flex gap-2 pt-1">
              <input value={reopenReason} onChange={(e) => setReopenReason(e.target.value)} placeholder="Why reopen?" className="flex-1 px-3 py-2 bg-[#F8F9FA] border border-[#E2E4E8] rounded-xl text-xs" />
              <button type="button" onClick={submitReopen} className="px-3 rounded-xl border border-[#E2E4E8] text-xs font-bold text-[#1E1E24]">Reopen</button>
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-2">
          <label className="block">
            <span className="block text-[11px] font-semibold text-[#1E1E24] mb-1">
              Starting cash{opening.lastClosed ? ` (counted at close of ${opening.lastClosed})` : ''}
            </span>
            <input type="number" step="any" min="0" value={openingText !== '' ? openingText : opening.amount ?? ''} onChange={(e) => setOpeningText(e.target.value)} placeholder="Cash in drawer at start" className={field} />
          </label>
          {opening.gap && <p className="text-[10px] text-amber-800">Some days since {opening.lastClosed} were not closed. Check the starting cash.</p>}
          <div className="bg-[#F8F9FA] rounded-xl p-2.5 space-y-1">
            <Line label="Cash sales" value={b.cashSales} sign="+" />
            <Line label="Cash khata payments" value={b.cashKhataPayments} sign="+" />
            <Line label="Cash refunds" value={b.cashRefunds} sign="−" />
            <Line label="Cash expenses" value={b.cashExpenses} sign="−" />
            <Line label="Cash purchases" value={b.cashPurchases} sign="−" />
            <Line label="Supplier payments (cash)" value={b.cashSupplierPayments} sign="−" />
            <Line label="Staff advances" value={b.staffAdvances} sign="−" />
            <Line label="Salary paid" value={b.salaryPayments} sign="−" />
            <div className="flex items-center justify-between text-xs pt-1 border-t border-[#E2E4E8]">
              <span className="font-bold text-[#1E1E24]">Expected cash</span>
              <span className="font-extrabold text-[#1E1E24]">{expected === null ? '—' : `₹${formatPrice(expected)}`}</span>
            </div>
          </div>
          <p className="text-[10px] text-[#6B6B75]">UPI (for checking, not cash): in ₹{formatPrice(b.upiIn)} · out ₹{formatPrice(b.upiOut)} · {b.billsCount} bills</p>
          {canClose && (
            <>
              <label className="block">
                <span className="block text-[11px] font-semibold text-[#1E1E24] mb-1">Cash counted now</span>
                <input type="number" step="any" min="0" value={countedText} onChange={(e) => setCountedText(e.target.value)} placeholder="₹" className={field} />
              </label>
              {diff !== null && (
                <p className={`text-xs font-bold ${diff < 0 ? 'text-red-600' : diff > 0 ? 'text-amber-700' : 'text-emerald-700'}`}>
                  {diff === 0 ? 'Matches expected cash' : `${diff < 0 ? 'Short' : 'Extra'} ₹${formatPrice(Math.abs(diff))}`}
                </p>
              )}
              {diff !== null && Math.abs(diff) > NOTE_REQUIRED_ABOVE && (
                <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Note (required: why is cash short / extra?)" className="w-full px-3 py-2 bg-[#F8F9FA] border border-[#E2E4E8] rounded-xl text-xs" />
              )}
              <button type="button" onClick={submitClose} disabled={counted === null || expected === null} className="w-full bg-[#1E1E24] text-white font-semibold py-2.5 rounded-xl text-xs disabled:opacity-50">
                Close {day === today ? 'today' : day}
              </button>
            </>
          )}
        </div>
      )}

      {msg && (
        <div className={`p-2.5 rounded-xl text-xs font-semibold border ${msg.ok ? 'bg-emerald-50 text-emerald-800 border-emerald-200' : 'bg-red-50 text-red-700 border-red-200'}`}>{msg.text}</div>
      )}

      {all.length > 0 && (
        <div>
          <button type="button" onClick={() => setShowHistory(!showHistory)} className="text-[11px] font-bold text-[#FF6B35]">
            {showHistory ? '▲ Hide past closings' : '▼ Past closings'}
          </button>
          {showHistory && (
            <div className="mt-2 border border-[#E2E4E8] rounded-xl divide-y divide-[#E2E4E8]/70 max-h-56 overflow-y-auto">
              {all.slice(0, 30).map((c) => (
                <div key={c.id} className="px-2.5 py-1.5 flex items-center justify-between gap-2 text-[11px]">
                  <div className="min-w-0">
                    <div className="font-bold text-[#1E1E24]">{c.dateKey} {c.status === 'reopened' && <span className="text-[10px] text-[#6B6B75]">(reopened)</span>}</div>
                    <div className="text-[10px] text-[#6B6B75] truncate">Counted ₹{formatPrice(c.countedCash)} · {c.closedBy}{c.note ? ` · ${c.note}` : ''}</div>
                  </div>
                  <span className={`font-extrabold shrink-0 ${c.difference < 0 ? 'text-red-600' : c.difference > 0 ? 'text-amber-700' : 'text-emerald-700'}`}>
                    {c.difference > 0 ? '+' : c.difference < 0 ? '−' : ''}₹{formatPrice(Math.abs(c.difference))}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
