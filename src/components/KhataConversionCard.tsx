// Phase 4a: review and apply the one-time "khata sales in revenue" conversion.
// Phase 6g: rebuilt with the kit; same backup-first rules.
import React, { useMemo, useState } from 'react';
import { BookUser, ChevronDown } from 'lucide-react';
import { formatPrice } from '../utils/format';
import { kv } from '../data/persistence';
import { KEYS } from '../data/keys';
import { exportAppDataJSON } from '../data/storage';
import { applyConversion, buildConversionPlan, getKhataRevenueMode, type ConversionPlan } from '../khata/khataRevenue';
import { authController } from '../auth/authController';
import { saveTextFile } from '../utils/saveFile';
import { Badge, Button, Card, CardHeader, Modal, cn } from '../ui';
import { FOCUS_RING } from '../ui/styles';

const rupees = (n: number) => `₹${formatPrice(n)}`;

function Section<T>({ title, note, rows, render }: { title: string; note: string; rows: T[]; render: (r: T) => React.ReactNode }) {
  const [open, setOpen] = useState(false);
  if (!rows.length) return null;
  return (
    <div className="rounded-control border border-line">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className={cn('flex min-h-[56px] w-full items-center justify-between gap-3 px-3 py-2 text-left hover:bg-surface-2', FOCUS_RING)}
      >
        <span className="min-w-0">
          <span className="block text-[13px] font-semibold text-ink">
            {title} <span className="tabular-nums text-muted">({rows.length})</span>
          </span>
          <span className="block text-[12px] text-muted">{note}</span>
        </span>
        <ChevronDown className={cn('h-4 w-4 shrink-0 text-faint transition-transform', open && 'rotate-180')} aria-hidden="true" />
      </button>
      {open && <ul className="max-h-56 divide-y divide-line overflow-y-auto border-t border-line">{rows.map(render)}</ul>}
    </div>
  );
}

const Row = ({ left, sub, right }: { left: string; sub: string; right: number }) => (
  <li className="flex items-center justify-between gap-3 px-3 py-2">
    <div className="min-w-0">
      <p className="truncate text-[13px] font-medium text-ink">{left}</p>
      <p className="truncate text-[12px] text-muted">{sub}</p>
    </div>
    <span className="shrink-0 text-[13px] font-semibold tabular-nums text-ink">{rupees(right)}</span>
  </li>
);

const Status = ({ status }: { status: { ok: boolean; text: string } }) => (
  <p
    role={status.ok ? 'status' : 'alert'}
    className={cn('rounded-control border px-3 py-2 text-[13px] font-medium', status.ok ? 'border-success/25 bg-success-soft text-success' : 'border-danger/25 bg-danger-soft text-danger')}
  >
    {status.text}
  </p>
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
      setStatus({ ok: false, text: `Backup could not be saved, so nothing was changed: ${e?.message || e}` });
      return;
    }
    const r = applyConversion();
    setBusy(false);
    if (!r.ok) {
      setStatus({ ok: false, text: `Conversion failed and was undone: ${r.error}` });
      return;
    }
    setStatus({ ok: true, text: 'Done. Khata sales now count on the day of the sale. Reloading…' });
    setMode('sale');
    setTimeout(() => window.location.reload(), 1500);
  };

  const since = kv.getItem(KEYS.KHATA_REVENUE_MODE) === 'sale';

  return (
    <Card padding="lg" className="space-y-4">
      <CardHeader
        icon={<BookUser />}
        title="Khata sales in revenue"
        subtitle={mode === 'sale' ? 'Counted on the day of the sale' : 'Counted only when paid'}
        action={mode === 'sale' ? <Badge tone="success">{since ? 'Active' : 'On'}</Badge> : <Badge tone="warning">Review needed</Badge>}
      />
      {mode === 'sale' ? (
        <p className="text-[13px] text-muted">
          Udhaar and staff-food sales count as revenue on the day of the sale (with recipe cost). Payments only reduce the balance.
        </p>
      ) : (
        <>
          <p className="text-[13px] text-muted">
            Today, udhaar sales are counted only when paid ("Khata Recovery" bills), and staff food is not counted. Review the change before
            switching: past months' sales and profit will move to the day of each sale.
          </p>
          {summary && (
            <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {([
                ['Recovery bills', summary.removeRecoveryBills.length],
                ['Udhaar entries', summary.udhaarToSales.length],
                ['Staff food', summary.staffFoodToSales.length],
                ['Old AI bills', summary.aiCashBillsToKhata.length],
              ] as const).map(([label, n]) => (
                <div key={label} className="rounded-control bg-surface-2 px-3 py-2">
                  <dt className="text-[12px] text-muted">{label}</dt>
                  <dd className="text-sm font-semibold tabular-nums text-ink">{n}</dd>
                </div>
              ))}
            </dl>
          )}
          <Button variant="secondary" fullWidth onClick={() => setPlan(buildConversionPlan())}>
            Review changes
          </Button>
        </>
      )}
      {status && !plan && <Status status={status} />}

      {plan && (
        <Modal
          open
          size="md"
          onClose={() => setPlan(null)}
          dismissible={!busy}
          title="Review: khata sales in revenue"
          description="Partner share for past months changes with these sales. A full backup is saved to Downloads first. Removed bills are kept in an archive. Needs an Admin PIN."
          footer={
            <>
              <Button variant="secondary" onClick={() => setPlan(null)} disabled={busy}>
                Not now
              </Button>
              <Button size="lg" loading={busy} disabled={mode === 'sale'} onClick={apply}>
                Back up & convert
              </Button>
            </>
          }
        >
          <div className="space-y-3">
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

            <div className="overflow-hidden rounded-control border border-line text-[13px] tabular-nums">
              <div className="grid grid-cols-4 gap-2 bg-surface-2 px-3 py-2 text-[12px] font-semibold text-muted">
                <span>Month</span>
                <span className="text-right">Sales now</span>
                <span className="text-right">After</span>
                <span className="text-right">Change</span>
              </div>
              {plan.monthly.map((m) => {
                const ch = m.after - m.before;
                return (
                  <div key={m.month} className="grid grid-cols-4 gap-2 border-t border-line px-3 py-1.5">
                    <span className="font-medium text-ink">{m.month}</span>
                    <span className="text-right text-ink">{rupees(m.before)}</span>
                    <span className="text-right text-ink">{rupees(m.after)}</span>
                    <span className={cn('text-right font-semibold', ch >= 0 ? 'text-success' : 'text-danger')}>
                      {ch >= 0 ? '+' : '−'}
                      {rupees(Math.abs(ch))}
                    </span>
                  </div>
                );
              })}
              <div className="grid grid-cols-4 gap-2 border-t border-line bg-surface-2 px-3 py-2 font-semibold text-ink">
                <span>Total</span>
                <span className="text-right">{rupees(plan.totals.before)}</span>
                <span className="text-right">{rupees(plan.totals.after)}</span>
                <span className="text-right">
                  {plan.totals.after - plan.totals.before < 0 ? '−' : ''}
                  {rupees(Math.abs(plan.totals.after - plan.totals.before))}
                </span>
              </div>
            </div>
            {status && <Status status={status} />}
          </div>
        </Modal>
      )}
    </Card>
  );
};
