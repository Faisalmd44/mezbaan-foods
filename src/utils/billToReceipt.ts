import type { BillWithItems, PaymentMode, ReceiptData } from '../types';

/**
 * Turns a saved bill into what the receipt viewer shows. Shared by the Sales
 * list and the Home dashboard's recent bills (moved from SalesScreen as is,
 * including the old placeholder GSTIN for bills saved without one).
 */
export function billToReceipt(item: BillWithItems): ReceiptData {
  const b = item.bill;
  return {
    billNumber: b.billNumber,
    timestampMillis: b.timestamp,
    lines: item.items.map((i) => ({
      name: i.itemName,
      qty: i.quantity,
      unitPrice: i.unitPrice,
      lineTotal: i.lineTotal,
    })),
    subtotal: b.subtotal,
    taxRate: b.taxRate,
    taxAmount: b.taxAmount,
    discountAmount: b.discountAmount,
    total: b.totalAmount,
    paymentMode: b.paymentMode as PaymentMode,
    cashReceived: b.cashReceived,
    changeGiven: b.changeGiven,
    staffName: b.staffName,
    customerName: b.customerName,
    gstin: b.gstin ?? '07AAAAA0000A1Z5',
  };
}
