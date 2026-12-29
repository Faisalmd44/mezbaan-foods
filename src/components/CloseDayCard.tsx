// Phase 4e: "Close day" card (Sales → Sales & Bills). Phase 6c: rebuilt with the kit; same rules.
import React, { useMemo, useState } from 'react';
import { CheckCircle2, ChevronDown, ChevronUp, Lock, LockOpen } from 'lucide-react';
import { formatPrice } from '../utils/format';
import { authController } from '../auth/authController';
import { toDateKey } from '../finance/profit';
import {
  cashBreakdown, closeDay, closingFor, expectedCash, loadClosings, reopenDay, suggestedOpening, NOTE_REQUIRED_ABOVE
} from '../closing/dailyClosing';
import { Badge, Button, Card, CardHeader, Input, cn } from '../ui';

const rupees = (n: number) => `₹${formatPrice(n)}`;

/** One line of the cash sum. Zero +/− lines are hidden, as before. */
const Line = ({ label, value, sign }: { label: string; value: number; sign: '+' | '−' | '' }) =>
  value === 0 && sign !== '' ? null : (
    <div className="flex items-center justify-between gap-3 py-1 text-[13px]">
      <dt className="text-muted">
        {sign && <span className={cn('inline-block w-4 font-semibold', sign === '+' ? 'text-success' : 'text-danger')}>{sign}</span>}
        {label}
      </dt>
      <dd className="font-medium tabular-nums text-ink">{rupees(value)}</dd>
    </div>
  );

function diffTone(d: number): 'success' | 'warning' | 'danger' {
  return d === 0 ? 'success' : d > 0 ? 'warning' : 'danger';
}

function signed(d: number): string {
  return `${d > 0 ? '+' : d < 0 ? '−' : ''}${rupees(Math.abs(d))}`;
}

/**
 * `dataVersion`: pass something that changes when bills or refunds change
 * (the bills array), so the cash sum is re-read after a sale or refund made
 * while this card is on screen.
 */
export const CloseDayCard: React.FC<{ onChanged?: () => void; dataVersion?: unknown }> = ({ onChanged, dataVersion }) => {
  const today = toDateKey(Date.now());
  const [day, setDay] = useState(today);
  const [tick, setTick] = useState(0);
  const all = useMemo(() => loadClosings(), [tick, dataVersion]);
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
  const b = useMemo(() => cashBreakdown(day), [day, tick, dataVersion]);
  const expected = Number.isFinite(openingCash) ? expectedCash(openingCash, b) : null;
  const counted = countedText === '' ? null : parseFloat(countedText);
  const diff = expected !== null && counted !== null && Number.isFinite(counted) ? counted - expected : null;
  const canClose = authController.can('day.close');
  const needsNote = diff !== null && Math.abs(diff) > NOTE_REQUIRED_ABOVE;

  const refresh = () => {
    setTick((t) => t + 1);
    onChanged?.();
  };

  const submitClose = async () => {
    setMsg(null);
    if (!(await authController.requirePermission('day.close', 'closing the day'))) return;
    const r = closeDay({ dateKey: day, openingCash, countedCash: counted ?? NaN, note });
    if (!r.ok) return setMsg({ ok: false, text: r.error });
    setMsg({ ok: true, text: `${day === today ? 'Today' : day} is closed.` });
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

  const status = closed
    ? `Closed by ${closing!.closedBy}`
    : closing?.status === 'reopened'
    ? `Reopened by ${closing.reopenedBy}`
    : 'Open: count the cash when you finish';

  return (
    <Card padding="lg" className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <CardHeader
          icon={closed ? <Lock /> : <LockOpen />}
          title={day === today ? 'Close today' : `Close ${day}`}
          subtitle={status}
          className="min-w-0 flex-1"
        />
        <Input
          type="date"
          aria-label="Day to close"
          value={day}
          max={today}
          onChange={(e) => {
            if (!e.target.value) return;
            setDay(e.target.value);
            setMsg(null);
          }}
          wrapperClassName="w-full space-y-0 sm:w-[170px]"
          className="tabular-nums"
        />
      </div>

      {closed ? (
        <div className="space-y-3">
          <dl className="rounded-control bg-surface-2 px-4 py-2">
            <Line label="Expected cash" value={closing!.expectedCash} sign="" />
            <Line label="Counted cash" value={closing!.countedCash} sign="" />
            <div className="flex items-center justify-between gap-3 border-t border-line py-2 text-[13px]">
              <dt className="font-semibold text-ink">Difference</dt>
              <dd>
                <Badge tone={diffTone(closing!.difference)}>{signed(closing!.difference)}</Badge>
              </dd>
            </div>
          </dl>
          {closing!.note && <p className="text-[13px] text-muted">Note: {closing!.note}</p>}
          {closing!.afterCloseSales.length > 0 && (
            <p className="rounded-control border border-warning/25 bg-warning-soft px-3 py-2 text-[13px] text-ink">
              Sold after closing (Admin approved): {closing!.afterCloseSales.join(', ')}
            </p>
          )}
          <p className="text-[12px] text-muted">Changes dated on this day need an Admin PIN.</p>
          {authController.can('day.reopen') && (
            <div className="flex items-end gap-2">
              <Input
                label="Reopen this day"
                value={reopenReason}
                onChange={(e) => setReopenReason(e.target.value)}
                placeholder="Why reopen?"
                wrapperClassName="flex-1"
              />
              <Button variant="secondary" onClick={submitReopen}>
                Reopen
              </Button>
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          <Input
            label={`Starting cash${opening.lastClosed ? ` (counted at close of ${opening.lastClosed})` : ''}`}
            numeric
            type="number"
            step="any"
            min="0"
            prefix="₹"
            value={openingText !== '' ? openingText : opening.amount ?? ''}
            onChange={(e) => setOpeningText(e.target.value)}
            placeholder="Cash in drawer at start"
          />
          {opening.gap && (
            <p className="rounded-control border border-warning/25 bg-warning-soft px-3 py-2 text-[13px] text-ink">
              Some days since {opening.lastClosed} were not closed. Check the starting cash.
            </p>
          )}

          <dl className="rounded-control bg-surface-2 px-4 py-2">
            <Line label="Cash sales" value={b.cashSales} sign="+" />
            <Line label="Cash khata payments" value={b.cashKhataPayments} sign="+" />
            <Line label="Cash refunds" value={b.cashRefunds} sign="−" />
            <Line label="Cash expenses" value={b.cashExpenses} sign="−" />
            <Line label="Cash purchases" value={b.cashPurchases} sign="−" />
            <Line label="Supplier payments (cash)" value={b.cashSupplierPayments} sign="−" />
            <Line label="Staff advances" value={b.staffAdvances} sign="−" />
            <Line label="Salary paid" value={b.salaryPayments} sign="−" />
            <div className="mt-1 flex items-baseline justify-between gap-3 border-t border-line pb-1 pt-2.5">
              <dt className="text-sm font-semibold text-ink">Expected cash in drawer</dt>
              <dd className="text-lg font-bold tabular-nums text-ink">{expected === null ? '—' : rupees(expected)}</dd>
            </div>
          </dl>
          <p className="text-[12px] text-muted tabular-nums">
            UPI (for checking, not cash): in {rupees(b.upiIn)} · out {rupees(b.upiOut)} · {b.billsCount} bills
          </p>

          {canClose && (
            <div className="space-y-3">
              <Input
                label="Cash counted now"
                numeric
                type="number"
                step="any"
                min="0"
                prefix="₹"
                value={countedText}
                onChange={(e) => setCountedText(e.target.value)}
                placeholder="Count the drawer"
                className="text-lg font-bold"
              />
              {diff !== null && (
                <div className="flex items-center justify-between gap-3">
                  <span className="text-[13px] text-muted">{diff === 0 ? 'Matches expected cash' : diff < 0 ? 'Cash is short' : 'Extra cash'}</span>
                  <Badge tone={diffTone(diff)}>{diff === 0 ? <CheckCircle2 className="h-3.5 w-3.5" /> : null}{signed(diff)}</Badge>
                </div>
              )}
              {needsNote && (
                <Input
                  label="Note (required)"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="Why is the cash short or extra?"
                  hint={`Needed when the difference is more than ${rupees(NOTE_REQUIRED_ABOVE)}.`}
                />
              )}
              <Button size="lg" fullWidth leftIcon={<Lock className="h-4 w-4" />} onClick={submitClose} disabled={counted === null || expected === null}>
                Close {day === today ? 'today' : day}
              </Button>
            </div>
          )}
        </div>
      )}

      {msg && (
        <p
          role={msg.ok ? 'status' : 'alert'}
          className={cn(
            'rounded-control border px-3 py-2 text-[13px] font-medium',
            msg.ok ? 'border-success/25 bg-success-soft text-success' : 'border-danger/25 bg-danger-soft text-danger'
          )}
        >
          {msg.text}
        </p>
      )}

      {all.length > 0 && (
        <div>
          <Button
            variant="ghost"
            className="-ml-3 text-brand-text"
            onClick={() => setShowHistory(!showHistory)}
            aria-expanded={showHistory}
            rightIcon={showHistory ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
          >
            Past closings
          </Button>
          {showHistory && (
            <ul className="mt-1 max-h-64 divide-y divide-line overflow-y-auto rounded-control border border-line">
              {all.slice(0, 30).map((c) => (
                <li key={c.id} className="flex items-center justify-between gap-3 px-3 py-2.5">
                  <div className="min-w-0">
                    <p className="text-[13px] font-semibold tabular-nums text-ink">
                      {c.dateKey}
                      {c.status === 'reopened' && <span className="ml-1.5 font-normal text-muted">(reopened)</span>}
                    </p>
                    <p className="truncate text-[12px] text-muted tabular-nums">
                      Counted {rupees(c.countedCash)} · {c.closedBy}
                      {c.note ? ` · ${c.note}` : ''}
                    </p>
                  </div>
                  <Badge tone={diffTone(c.difference)} size="sm">
                    {signed(c.difference)}
                  </Badge>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </Card>
  );
};
