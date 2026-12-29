/**
 * Editable bill draft from the AI assistant (Phase 7a). Pure functions so the
 * fix-up steps (change quantity, swap a "not sure" dish, add a missed word,
 * change payment) are tested. Nothing here saves anything: the draft goes to
 * the normal checkout (Billing) or the AI's Confirm & save, which use the
 * same order path as POS.
 */
import type { CartLine, MenuItem } from '../types';
import { computeBillTotals, type BillTotals } from '../finance/billTotals';
import type { VoiceDraft, VoiceLine, VoicePayment } from './parseBill';

export interface DraftLine {
  itemId: number;
  name: string;
  unitPrice: number;
  isVeg: boolean;
  qty: number;
  uncertain: boolean;
  reason?: VoiceLine['reason'];
  heard?: string;
  alternatives: { id: number; name: string }[];
}

export interface BillDraft {
  lines: DraftLine[];
  customerName: string | null;
  payment: VoicePayment;
  paymentHeard: boolean;
  unknown: string[];
  transcript: string;
}

export const REASON_TEXT: Record<NonNullable<VoiceLine['reason']>, string> = {
  'close-match': 'Not sure: check the dish',
  'two-dishes': 'Could be another dish',
  'off-menu': 'Switched off in Menu',
  'part-quantity': 'Part quantity: check',
};

const lineFromItem = (item: MenuItem, qty: number, extra: Partial<DraftLine> = {}): DraftLine => ({
  itemId: item.id,
  name: item.name,
  unitPrice: item.price,
  isVeg: item.isVeg,
  qty,
  uncertain: false,
  alternatives: [],
  ...extra,
});

export function fromVoiceDraft(v: VoiceDraft): BillDraft {
  return {
    lines: v.lines.map((l) =>
      lineFromItem(l.item, l.qty, {
        uncertain: l.uncertain,
        reason: l.reason,
        heard: l.heard,
        alternatives: l.alternatives.map((a) => ({ id: a.id, name: a.name })),
      })
    ),
    customerName: v.customerName,
    payment: v.payment,
    paymentHeard: v.paymentHeard,
    unknown: [...v.unknown],
    transcript: v.transcript,
  };
}

/** Sets a line's quantity; 0 or less removes it. A checked quantity is no longer "not sure" for that reason. */
export function setQty(d: BillDraft, itemId: number, qty: number): BillDraft {
  const lines = d.lines
    .map((l) => (l.itemId === itemId ? { ...l, qty, ...(l.reason === 'part-quantity' && Number.isInteger(qty) ? { uncertain: false, reason: undefined } : {}) } : l))
    .filter((l) => l.qty > 0);
  return { ...d, lines };
}

/** Marks a "not sure" line as checked (the cashier confirmed it). */
export function markSure(d: BillDraft, itemId: number): BillDraft {
  return { ...d, lines: d.lines.map((l) => (l.itemId === itemId ? { ...l, uncertain: false, reason: undefined, alternatives: [] } : l)) };
}

/** Replaces a line's dish (e.g. with its alternative); merges if that dish is already on the bill. */
export function swapItem(d: BillDraft, fromItemId: number, to: MenuItem): BillDraft {
  const from = d.lines.find((l) => l.itemId === fromItemId);
  if (!from) return d;
  const rest = d.lines.filter((l) => l.itemId !== fromItemId);
  const existing = rest.find((l) => l.itemId === to.id);
  if (existing) return { ...d, lines: rest.map((l) => (l.itemId === to.id ? { ...l, qty: l.qty + from.qty } : l)) };
  const idx = d.lines.indexOf(from);
  const lines = [...rest];
  lines.splice(idx, 0, lineFromItem(to, from.qty, { heard: from.heard }));
  return { ...d, lines };
}

/** Adds a dish (from the tap-to-fix picker); removes the unknown word it replaces. */
export function addItem(d: BillDraft, item: MenuItem, qty = 1, replacesWord?: string): BillDraft {
  const unknown = replacesWord ? d.unknown.filter((_, i) => i !== d.unknown.indexOf(replacesWord)) : d.unknown;
  const existing = d.lines.find((l) => l.itemId === item.id);
  const lines = existing ? d.lines.map((l) => (l.itemId === item.id ? { ...l, qty: l.qty + qty } : l)) : [...d.lines, lineFromItem(item, qty)];
  return { ...d, lines, unknown };
}

export function dropUnknown(d: BillDraft, word: string): BillDraft {
  const i = d.unknown.indexOf(word);
  return i < 0 ? d : { ...d, unknown: d.unknown.filter((_, k) => k !== i) };
}

export function setPayment(d: BillDraft, payment: VoicePayment): BillDraft {
  return { ...d, payment, paymentHeard: true };
}

export function toCartLines(d: BillDraft): CartLine[] {
  return d.lines.map((l) => ({ itemId: l.itemId, name: l.name, unitPrice: l.unitPrice, quantity: l.qty, isVeg: l.isVeg, lineTotal: Math.round(l.qty * l.unitPrice * 100) / 100 }));
}

/** Same totals rule as Billing (src/finance/billTotals.ts). */
export function draftTotals(d: BillDraft, gstEnabled: boolean, gstRate: number): BillTotals {
  return computeBillTotals({ lineTotals: toCartLines(d).map((l) => l.lineTotal), gstEnabled, gstRate });
}

export function needsCheck(d: BillDraft): boolean {
  return d.lines.some((l) => l.uncertain);
}
