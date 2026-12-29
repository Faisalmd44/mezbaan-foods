// Phase 4b: refund a bill (full or partial). Phase 6c: rebuilt with the kit.
import React, { useState } from 'react';
import { RotateCcw } from 'lucide-react';
import type { BillWithItems } from '../types';
import { formatPrice } from '../utils/format';
import { createRefund, METHOD_LABEL, refundMethodFor, refundableAmount, refundedAmount, refundsForBill } from '../refunds/refunds';
import { authController } from '../auth/authController';
import { allowChangeOn, todayKey } from '../closing/guards';
import { toDateKey } from '../finance/profit';
import { Button, Chip, Input, Modal } from '../ui';

const rupees = (n: number) => `₹${formatPrice(n)}`;

export const RefundModal: React.FC<{ bill: BillWithItems; onClose: (refunded: boolean) => void }> = ({ bill, onClose }) => {
  const left = refundableAmount(bill);
  const [amountText, setAmountText] = useState(left.toFixed(2));
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const method = refundMethodFor(bill.bill.paymentMode);
  const previous = refundsForBill(bill.bill.billNumber);

  const submit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setError(null);
    const amount = parseFloat(amountText);
    if (!(amount > 0)) {
      setError('Enter the amount to refund.');
      return;
    }
    if (!reason.trim()) {
      setError('Please write a reason.');
      return;
    }
    if (!(await authController.requirePermission('refund', `a refund of ₹${formatPrice(amount)} on ${bill.bill.billNumber}`))) return;
    // Phase 4e: the bill's day or today may be closed.
    if (!(await allowChangeOn(toDateKey(bill.bill.timestamp), 'a refund for a bill'))) return;
    if (!(await allowChangeOn(todayKey(), 'a refund'))) return;
    setBusy(true);
    const r = createRefund({ billNumber: bill.bill.billNumber, amount, reason });
    setBusy(false);
    if (!r.ok) {
      setError(r.error);
      return;
    }
    onClose(true);
  };

  const stats: [string, number][] = [
    ['Bill total', bill.bill.totalAmount],
    ['Refunded', refundedAmount(bill.bill.billNumber)],
    ['Left', left],
  ];

  return (
    <Modal
      open
      size="sm"
      onClose={() => onClose(false)}
      dismissible={!busy}
      title={`Refund ${bill.bill.billNumber}`}
      description="Counts on today's sales. Stock and recipe cost are not changed. Needs an Admin PIN."
      footer={
        <>
          <Button variant="secondary" onClick={() => onClose(false)} disabled={busy}>
            Cancel
          </Button>
          <Button variant="danger" size="lg" loading={busy} disabled={left <= 0} onClick={() => submit()} leftIcon={<RotateCcw className="h-4 w-4" />}>
            {busy ? 'Saving' : `Refund ${rupees(parseFloat(amountText) > 0 ? parseFloat(amountText) : 0)}`}
          </Button>
        </>
      }
    >
      <form onSubmit={submit} className="space-y-4">
        <dl className="grid grid-cols-3 gap-2">
          {stats.map(([label, value]) => (
            <div key={label} className="rounded-control bg-surface-2 px-3 py-2">
              <dt className="text-[12px] text-muted">{label}</dt>
              <dd className="text-sm font-semibold tabular-nums text-ink">{rupees(value)}</dd>
            </div>
          ))}
        </dl>

        {previous.length > 0 && (
          <ul className="space-y-1 text-[12px] text-muted tabular-nums">
            {previous.map((r) => (
              <li key={r.refundNumber}>
                {r.refundNumber} · {r.dateKey} · {rupees(r.amount)} · {r.reason}
              </li>
            ))}
          </ul>
        )}

        <div className="flex items-end gap-2">
          <Input
            label="Amount to refund"
            numeric
            type="number"
            step="any"
            min="0"
            prefix="₹"
            value={amountText}
            onChange={(e) => setAmountText(e.target.value)}
            wrapperClassName="flex-1"
            className="font-semibold"
          />
          <Chip selected={parseFloat(amountText) === left} onClick={() => setAmountText(left.toFixed(2))}>
            Full
          </Chip>
        </div>

        <Input label="Reason" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. wrong item, cold food" />

        <p className="text-[13px] text-muted">
          Money goes back as <strong className="font-semibold text-ink">{METHOD_LABEL[method]}</strong>
        </p>

        {error && (
          <p role="alert" className="rounded-control border border-danger/25 bg-danger-soft px-3 py-2 text-[13px] font-medium text-danger">
            {error}
          </p>
        )}
        {/* Enter key submits */}
        <button type="submit" className="hidden" aria-hidden="true" tabIndex={-1} />
      </form>
    </Modal>
  );
};
