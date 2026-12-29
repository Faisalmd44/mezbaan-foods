// Phase 4b: refund a bill (full or partial). Existing modal styles.
import React, { useState } from 'react';
import { X } from 'lucide-react';
import type { BillWithItems } from '../types';
import { formatPrice } from '../utils/format';
import { createRefund, METHOD_LABEL, refundMethodFor, refundableAmount, refundedAmount, refundsForBill } from '../refunds/refunds';
import { authController } from '../auth/authController';
import { allowChangeOn, todayKey } from '../closing/guards';
import { toDateKey } from '../finance/profit';

export const RefundModal: React.FC<{ bill: BillWithItems; onClose: (refunded: boolean) => void }> = ({ bill, onClose }) => {
  const left = refundableAmount(bill);
  const [amountText, setAmountText] = useState(left.toFixed(2));
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const method = refundMethodFor(bill.bill.paymentMode);
  const previous = refundsForBill(bill.bill.billNumber);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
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

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
      <div className="bg-white rounded-2xl max-w-sm w-full shadow-2xl overflow-hidden">
        <div className="p-4 border-b border-[#E2E4E8] flex items-center justify-between">
          <h3 className="font-bold text-[#1E1E24] text-base">Refund {bill.bill.billNumber}</h3>
          <button type="button" onClick={() => onClose(false)} className="text-neutral-400 hover:text-neutral-700">
            <X className="w-5 h-5" />
          </button>
        </div>
        <form onSubmit={submit} className="p-4 space-y-3 text-xs">
          <div className="grid grid-cols-3 gap-2">
            <div className="bg-[#F8F9FA] rounded-xl p-2">
              <span className="text-[#6B6B75] block">Bill total</span>
              <span className="font-bold text-[#1E1E24]">₹{formatPrice(bill.bill.totalAmount)}</span>
            </div>
            <div className="bg-[#F8F9FA] rounded-xl p-2">
              <span className="text-[#6B6B75] block">Refunded</span>
              <span className="font-bold text-[#1E1E24]">₹{formatPrice(refundedAmount(bill.bill.billNumber))}</span>
            </div>
            <div className="bg-[#F8F9FA] rounded-xl p-2">
              <span className="text-[#6B6B75] block">Left</span>
              <span className="font-bold text-[#1E1E24]">₹{formatPrice(left)}</span>
            </div>
          </div>
          {previous.length > 0 && (
            <div className="text-[10px] text-[#6B6B75]">
              {previous.map((r) => (
                <div key={r.refundNumber}>{r.refundNumber} · {r.dateKey} · ₹{formatPrice(r.amount)} · {r.reason}</div>
              ))}
            </div>
          )}
          <label className="block">
            <span className="block font-semibold text-[#1E1E24] mb-1">Amount to refund (₹)</span>
            <div className="flex gap-2">
              <input
                type="number"
                step="any"
                min="0"
                value={amountText}
                onChange={(e) => setAmountText(e.target.value)}
                className="flex-1 px-3 py-2 bg-[#F8F9FA] border border-[#E2E4E8] rounded-xl text-sm font-bold text-[#1E1E24]"
              />
              <button type="button" onClick={() => setAmountText(left.toFixed(2))} className="px-3 rounded-xl border border-[#E2E4E8] font-bold text-[#1E1E24]">
                Full
              </button>
            </div>
          </label>
          <label className="block">
            <span className="block font-semibold text-[#1E1E24] mb-1">Reason</span>
            <input
              type="text"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="e.g. wrong item, cold food"
              className="w-full px-3 py-2 bg-[#F8F9FA] border border-[#E2E4E8] rounded-xl text-xs text-[#1E1E24]"
            />
          </label>
          <p className="text-[11px] text-[#1E1E24]"><span className="text-[#6B6B75]">Money goes back as:</span> <strong>{METHOD_LABEL[method]}</strong></p>
          <p className="text-[10px] text-[#6B6B75]">Counts on today's sales. Stock and recipe cost are not changed. Needs an Admin PIN.</p>
          {error && <p className="text-xs text-red-600 bg-red-50 p-2 rounded-lg border border-red-200">{error}</p>}
          <div className="pt-1 flex gap-2">
            <button type="button" onClick={() => onClose(false)} className="flex-1 py-2.5 rounded-xl border border-[#E2E4E8] font-semibold text-[#6B6B75]">
              Cancel
            </button>
            <button type="submit" disabled={busy || left <= 0} className="flex-1 py-2.5 rounded-xl bg-red-600 text-white font-bold disabled:opacity-50">
              {busy ? 'Saving…' : 'Refund'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
