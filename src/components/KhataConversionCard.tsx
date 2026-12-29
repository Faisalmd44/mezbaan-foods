// Phase 4a: review and apply the one-time "khata sales in revenue" conversion.
// Uses the existing Settings card / modal styles.
import React, { useMemo, useState } from 'react';
import { X } from 'lucide-react';
import { formatPrice } from '../utils/format';
import { kv } from '../data/persistence';
import { KEYS } from '../data/keys';
import { exportAppDataJSON } from '../data/storage';
import { applyConversion, buildConversionPlan, getKhataRevenueMode, type ConversionPlan } from '../khata/khataRevenue';
import { authController } from '../auth/authController';
import { saveTextFile } from '../utils/saveFile';

function Section<T>({ title, note, rows, render }: { title: string; note: string; rows: T[]; render: (r: T) => React.ReactNode }) {
  const [open, setOpen] = useState(false);
  if (!rows.length) return null;
  return (
    <div className="border border-[#E2E4E8] rounded-xl">
      <button type="button" onClick={() => setOpen(!open)} className="w-full p-2.5 flex items-center justify-between text-left">
        <span>
          <span className="block text-xs font-bold text-[#1E1E24]">{title} ({rows.length})</span>
          <span className="block text-[10px] text-[#6B6B75]">{note}</span>
        </span>
        <span className="text-[10px] font-bold text-[#FF6B35]">{open ? '▲' : '▼'}</span>
      </button>
      {open && <div className="max-h-48 overflow-y-auto divide-y divide-[#E2E4E8]/70 border-t border-[#E2E4E8]">{rows.map(render)}</div>}
    </div>
  );
}

const Row = ({ left, sub, right }: { left: string; sub: string; right: number }) => (
  <div className="px-2.5 py-1.5 flex items-center justify-between gap-2 text-[11px]">
    <div className="min-w-0">
      <div className="font-bold text-[#1E1E24] truncate">{left}</div>
      <div className="text-[10px] text-[#6B6B75] truncate">{sub}</div>
    </div>
    <div className="font-extrabold text-[#1E1E24] shrink-0">₹{formatPrice(right)}</div>
  </div>
);

export const KhataConversionCard: React.FC = () => {
  const [mode, setMode] = useState(() => getKhataRevenueMode());
  const [plan, setPlan] = useState<ConversionPlan | null>(null);
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const summary = useMemo(() => (mode === 'payment' ? buildConversionPlan() : null), [mode]);

  const apply = async () => {
    if (!(await authController.requirePermission('data.restore', 'changing past khata records'))) return;
    setBusy(true);
    setStatus({ ok: true, text: 'Saving a backup first…' });
    try {
      const d = new Date();
      const stamp = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}_${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}`;
      await saveTextFile(`Mezbaan_Before_Khata_Conversion_${stamp}.json`, exportAppDataJSON());
    } catch (e: any) {
      setBusy(false);
      setStatus({ ok: false, text: `❌ Backup could not be saved, so nothing was changed: ${e?.message || e}` });
      return;
    }
    const r = applyConversion();
    setBusy(false);
    if (!r.ok) {
      setStatus({ ok: false, text: `❌ Conversion failed and was undone: ${r.error}` });
      return;
    }
    setStatus({ ok: true, text: '✅ Done. Khata sales now count on the day of the sale. Reloading…' });
    setMode('sale');
    setTimeout(() => window.location.reload(), 1500);
  };

  const since = kv.getItem(KEYS.KHATA_REVENUE_MODE) === 'sale';

  return (
    <div className="bg-white rounded-2xl border border-[#E2E4E8] p-5 shadow-xs mb-5">
      <h3 className="text-base font-bold text-[#1E1E24] mb-1">Khata Sales in Revenue</h3>
      {mode === 'sale' ? (
        <p className="text-xs text-[#6B6B75]">
          {since ? 'Active.' : ''} Udhaar and staff-food sales count as revenue on the day of the sale (with recipe cost). Payments only reduce the balance.
        </p>
      ) : (
        <>
          <p className="text-xs text-[#6B6B75] mb-3">
            Today, udhaar sales are counted only when paid ("Khata Recovery" bills), and staff food is not counted. Review the change
            before switching: past months' sales and profit will move to the day of each sale.
          </p>
          {summary && (
            <p className="text-[11px] text-[#1E1E24] mb-3">
              {summary.removeRecoveryBills.length} recovery bills · {summary.udhaarToSales.length} udhaar entries ·{' '}
              {summary.staffFoodToSales.length} staff food entries · {summary.aiCashBillsToKhata.length} old AI bills
            </p>
          )}
          <button type="button" onClick={() => setPlan(buildConversionPlan())} className="w-full bg-[#1E1E24] text-white font-semibold py-2.5 px-4 rounded-xl text-xs">
            Review changes
          </button>
        </>
      )}
      {status && !plan && (
        <div className={`mt-3 p-2.5 rounded-xl text-xs font-semibold border ${status.ok ? 'bg-emerald-50 text-emerald-800 border-emerald-200' : 'bg-red-50 text-red-700 border-red-200'}`}>{status.text}</div>
      )}

      {plan && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
          <div className="bg-white rounded-2xl max-w-md w-full shadow-2xl overflow-hidden max-h-[90vh] flex flex-col">
            <div className="p-4 border-b border-[#E2E4E8] flex items-center justify-between">
              <h3 className="font-bold text-[#1E1E24] text-base">Review: khata sales in revenue</h3>
              <button type="button" onClick={() => setPlan(null)} className="text-neutral-400 hover:text-neutral-700">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-4 space-y-3 overflow-y-auto text-xs">
              <Section
                title="Recovery bills to remove"
                note="Payments that were counted as sales. The payment stays in the khata."
                rows={plan.removeRecoveryBills}
                render={(r) => <Row key={r.billNumber} left={`${r.customer} — ${r.billNumber}`} sub={`${r.date} · ${r.paymentMode}`} right={r.amount} />}
              />
              <Section
                title="Udhaar entries that become sales"
                note="Counted on the udhaar date. Items matched to the menu get recipe cost."
                rows={plan.udhaarToSales}
                render={(r) => <Row key={r.txId} left={r.customer} sub={`${r.date} · ${r.description || 'Udhaar'}${r.itemsMatched ? '' : ' · no recipe cost'}`} right={r.amount} />}
              />
              <Section
                title="Staff food that becomes sales"
                note="Food staff took on khata. Their salary deduction is unchanged."
                rows={plan.staffFoodToSales}
                render={(r) => <Row key={r.entryId} left={r.staff} sub={`${r.date} · ${r.description}${r.itemsMatched ? '' : ' · no recipe cost'}`} right={r.amount} />}
              />
              <Section
                title="Old AI bills to relabel"
                note="Saved as CASH by the old AI though they were udhaar. Becomes a khata sale; no new bill."
                rows={plan.aiCashBillsToKhata}
                render={(r) => <Row key={r.billNumber} left={`${r.customer} — ${r.billNumber}`} sub={r.date} right={r.amount} />}
              />

              <div className="border border-[#E2E4E8] rounded-xl overflow-hidden">
                <div className="grid grid-cols-4 bg-[#F8F9FA] px-2.5 py-1.5 text-[10px] font-bold text-[#6B6B75]">
                  <span>Month</span><span className="text-right">Sales now</span><span className="text-right">After</span><span className="text-right">Change</span>
                </div>
                {plan.monthly.map((m) => (
                  <div key={m.month} className="grid grid-cols-4 px-2.5 py-1 text-[11px] border-t border-[#E2E4E8]/70">
                    <span className="font-bold text-[#1E1E24]">{m.month}</span>
                    <span className="text-right">₹{formatPrice(m.before)}</span>
                    <span className="text-right">₹{formatPrice(m.after)}</span>
                    <span className={`text-right font-bold ${m.after - m.before >= 0 ? 'text-emerald-700' : 'text-red-600'}`}>
                      {m.after - m.before >= 0 ? '+' : ''}₹{formatPrice(m.after - m.before)}
                    </span>
                  </div>
                ))}
                <div className="grid grid-cols-4 px-2.5 py-1.5 text-[11px] border-t border-[#E2E4E8] font-extrabold">
                  <span>Total</span>
                  <span className="text-right">₹{formatPrice(plan.totals.before)}</span>
                  <span className="text-right">₹{formatPrice(plan.totals.after)}</span>
                  <span className="text-right">₹{formatPrice(plan.totals.after - plan.totals.before)}</span>
                </div>
              </div>
              <p className="text-[10px] text-[#6B6B75]">
                Partner share for past months changes with these sales. A full backup is saved to Downloads first. Removed bills are kept
                in an archive. Needs an Admin PIN.
              </p>
              {status && (
                <div className={`p-2.5 rounded-xl text-xs font-semibold border ${status.ok ? 'bg-emerald-50 text-emerald-800 border-emerald-200' : 'bg-red-50 text-red-700 border-red-200'}`}>{status.text}</div>
              )}
            </div>
            <div className="p-4 border-t border-[#E2E4E8] flex gap-2">
              <button type="button" onClick={() => setPlan(null)} className="flex-1 py-2.5 rounded-xl border border-[#E2E4E8] text-xs font-semibold text-[#6B6B75]">
                Not now
              </button>
              <button type="button" disabled={busy || mode === 'sale'} onClick={apply} className="flex-1 py-2.5 rounded-xl bg-[#1E1E24] text-white text-xs font-bold disabled:opacity-50">
                {busy ? 'Working…' : 'Back up & convert'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
