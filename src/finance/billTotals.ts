import { percentOf, roundRupees, sumRupees, toPaise, fromPaise } from './money';

export interface BillTotalsInput {
  /** Line totals (unit price × quantity) in rupees. */
  lineTotals: number[];
  /** Percentage discount, used only when no flat discount is given. */
  discountPercent?: number;
  /** Flat rupee discount; when > 0 it takes precedence over the percentage. */
  discountFlat?: number | null;
  gstEnabled: boolean;
  gstRate: number;
}

export interface BillTotals {
  subtotal: number;
  discountAmount: number;
  taxableAmount: number;
  taxRate: number;
  taxAmount: number;
  total: number;
}

/**
 * Bill arithmetic shared by POS checkout and AI-created bills.
 * Same rules the POS always used; every amount is rounded to the paisa
 * so what is stored equals what is printed.
 */
export function computeBillTotals(input: BillTotalsInput): BillTotals {
  const subtotal = sumRupees(input.lineTotals);

  let discountAmount: number;
  const flat = Number(input.discountFlat);
  if (isFinite(flat) && flat > 0) {
    discountAmount = Math.min(subtotal, roundRupees(flat));
  } else {
    const pct = Number(input.discountPercent) || 0;
    discountAmount = Math.min(subtotal, Math.max(0, percentOf(subtotal, pct)));
  }

  const taxableAmount = Math.max(0, fromPaise(toPaise(subtotal) - toPaise(discountAmount)));
  const taxRate = input.gstEnabled ? Number(input.gstRate) || 0 : 0;
  const taxAmount = input.gstEnabled ? percentOf(taxableAmount, taxRate) : 0;
  const total = Math.max(0, fromPaise(toPaise(taxableAmount) + toPaise(taxAmount)));

  return { subtotal, discountAmount, taxableAmount, taxRate, taxAmount, total };
}
