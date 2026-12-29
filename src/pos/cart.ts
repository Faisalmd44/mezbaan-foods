/**
 * Billing cart rules (Phase 6b). Moved out of PosScreen unchanged so they can
 * be tested; the screen only draws them.
 */
import type { CartLine, MenuItem, PaymentMode } from '../types';
import { roundRupees } from '../finance/money';

export type Cart = Record<number, CartLine>;

/** Adds one of `item`. Unavailable items are ignored. */
export function addOne(cart: Cart, item: Pick<MenuItem, 'id' | 'name' | 'price' | 'isVeg' | 'isAvailable'>): Cart {
  if (!item.isAvailable) return cart;
  const existing = cart[item.id];
  if (existing) {
    const quantity = existing.quantity + 1;
    return { ...cart, [item.id]: { ...existing, quantity, lineTotal: quantity * existing.unitPrice } };
  }
  return {
    ...cart,
    [item.id]: { itemId: item.id, name: item.name, unitPrice: item.price, quantity: 1, isVeg: item.isVeg, lineTotal: item.price },
  };
}

/** Removes one; the line disappears at zero. */
export function removeOne(cart: Cart, itemId: number): Cart {
  const existing = cart[itemId];
  if (!existing) return cart;
  if (existing.quantity <= 1) {
    const copy = { ...cart };
    delete copy[itemId];
    return copy;
  }
  const quantity = existing.quantity - 1;
  return { ...cart, [itemId]: { ...existing, quantity, lineTotal: quantity * existing.unitPrice } };
}

/** Lines in name order, as printed. */
export function cartLinesOf(cart: Cart): CartLine[] {
  return Object.values(cart).sort((a, b) => a.name.localeCompare(b.name));
}

export function itemCount(lines: CartLine[]): number {
  return lines.reduce((sum, line) => sum + line.quantity, 0);
}

/** Cash typed by the cashier, or null when empty / not a number. */
export function parseCash(text: string): number | null {
  return parseFloat(text) || null;
}

export function changeDue(mode: PaymentMode, cashReceived: number | null, total: number): number | null {
  return mode === 'CASH' && cashReceived !== null ? Math.max(0, roundRupees(cashReceived - total)) : null;
}

/** Cash sales need enough cash typed in; other modes only need items. */
export function canPlaceOrder(lineCount: number, mode: PaymentMode, cashReceived: number | null, total: number): boolean {
  if (lineCount === 0) return false;
  if (mode === 'CASH') return cashReceived !== null && cashReceived >= total;
  return true;
}

/** Exact amount, next ₹10, then +50 and +100 (duplicates removed). */
export function quickCashOptions(total: number): number[] {
  if (total <= 0) return [];
  const rounded = Math.ceil(total / 10) * 10;
  return Array.from(new Set([total, rounded, rounded + 50, rounded + 100])).slice(0, 4);
}

export const PAYMENT_MODES: PaymentMode[] = ['CASH', 'UPI', 'OTHER', 'CUSTOMER_KHATA', 'STAFF_KHATA'];

export const PAYMENT_LABEL: Record<PaymentMode, string> = {
  CASH: 'Cash',
  UPI: 'UPI',
  OTHER: 'Other',
  CUSTOMER_KHATA: 'Customer khata',
  STAFF_KHATA: 'Staff khata',
};

export const DISCOUNT_PRESETS = [0, 5, 10] as const;
