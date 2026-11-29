import { ReceiptData } from '../types';
import { exportAppDataJSON } from '../data/storage';

const SHEET_URL_KEY = 'mezbaan_google_sheet_url';

export function getGoogleSheetUrl(): string {
  return localStorage.getItem(SHEET_URL_KEY) || '';
}

export function setGoogleSheetUrl(url: string): void {
  localStorage.setItem(SHEET_URL_KEY, url.trim());
}

export async function syncBillToGoogleSheet(receipt: ReceiptData): Promise<boolean> {
  const url = getGoogleSheetUrl();
  if (!url) return false;

  const itemsSummary = receipt.lines
    .map((l) => `${l.name} x${l.qty}`)
    .join(', ');

  const payload = {
    action: 'appendBill',
    bill: {
      billNumber: receipt.billNumber,
      dateTime: new Date(receipt.timestampMillis).toLocaleString('en-IN'),
      customerName: receipt.customerName || 'Walk-in',
      itemsSummary,
      subtotal: receipt.subtotal,
      discountAmount: receipt.discountAmount,
      taxAmount: receipt.taxAmount,
      totalAmount: receipt.total,
      paymentMode: receipt.paymentMode,
      staffName: receipt.staffName
    },
    fullBackupJson: exportAppDataJSON()
  };

  try {
    await fetch(url, {
      method: 'POST',
      mode: 'no-cors',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(payload)
    });
    return true;
  } catch (e) {
    console.error('Google Sheet sync error:', e);
    return false;
  }
}

export async function syncFullBackupToGoogleSheet(): Promise<boolean> {
  const url = getGoogleSheetUrl();
  if (!url) return false;

  try {
    await fetch(url, {
      method: 'POST',
      mode: 'no-cors',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({
        action: 'fullBackupOnly',
        fullBackupJson: exportAppDataJSON()
      })
    });
    return true;
  } catch (e) {
    console.error('Full backup sync failed:', e);
    return false;
  }
}

export async function fetchBackupFromGoogleSheet(): Promise<string | null> {
  const url = getGoogleSheetUrl();
  if (!url) return null;

  try {
    const res = await fetch(url);
    const text = await res.text();
    const parsed = JSON.parse(text);
    if (parsed && parsed.bills) {
      return text;
    }
    return null;
  } catch (e) {
    console.error('Restore from Google Sheet failed:', e);
    return null;
  }
}
