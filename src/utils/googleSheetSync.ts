import { CapacitorHttp } from '@capacitor/core';
import { ReceiptData } from '../types';
import { exportAppDataJSON } from '../data/storage';
import { getGoogleSheetUrl, setGoogleSheetUrl } from '../data/devicePrefs';

export { getGoogleSheetUrl, setGoogleSheetUrl };

/**
 * Full backup (same as the file export, which already includes khata,
 * purchases, recipes, salary, attendance + attendanceByName) with inline
 * base64 menu images removed, so a Google Sheet cell's 50k-char limit is
 * not exceeded.
 */
function buildCompactBackupJSON(): string {
  const raw = exportAppDataJSON();
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed.menuItems)) {
      parsed.menuItems = parsed.menuItems.map((item: any) => ({
        ...item,
        imageUrl: item.imageUrl && String(item.imageUrl).startsWith('data:') ? '' : item.imageUrl
      }));
    }
    return JSON.stringify(parsed);
  } catch {
    return raw;
  }
}

async function postToAppsScript(url: string, payload: Record<string, any>): Promise<{ ok: boolean; message?: string }> {
  const cleanUrl = url.trim();
  if (!cleanUrl.startsWith('https://script.google.com/')) {
    return { ok: false, message: 'Invalid URL. Must start with https://script.google.com/macros/s/...' };
  }

  try {
    const res = await CapacitorHttp.post({
      url: cleanUrl,
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      data: JSON.stringify(payload),
      connectTimeout: 15000,
      readTimeout: 15000
    });
    if (res.status >= 200 && res.status < 400) {
      return { ok: true };
    }
    return { ok: false, message: `Server returned HTTP ${res.status}. Ensure Apps Script deployment access is set to "Anyone".` };
  } catch (nativeErr) {
    // Fallback to browser fetch if running outside native Android
    try {
      await fetch(cleanUrl, {
        method: 'POST',
        mode: 'no-cors',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(payload)
      });
      return { ok: true };
    } catch (fetchErr: any) {
      return { ok: false, message: fetchErr?.message || 'Network request failed' };
    }
  }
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
    fullBackupJson: buildCompactBackupJSON()
  };

  const result = await postToAppsScript(url, payload);
  return result.ok;
}

export async function syncFullBackupToGoogleSheet(): Promise<{ ok: boolean; message?: string }> {
  const url = getGoogleSheetUrl();
  if (!url) return { ok: false, message: 'No Google Sheet URL configured.' };

  return await postToAppsScript(url, {
    action: 'fullBackupOnly',
    fullBackupJson: buildCompactBackupJSON()
  });
}

export async function fetchBackupFromGoogleSheet(): Promise<string | null> {
  const url = getGoogleSheetUrl();
  if (!url) return null;

  const tryParseBackup = (raw: any): string | null => {
    try {
      let data = typeof raw === 'string' ? JSON.parse(raw.trim()) : raw;
      if (typeof data === 'string') data = JSON.parse(data.trim());
      if (data && typeof data === 'object' && (Array.isArray(data.bills) || Array.isArray(data.menuItems) || data.version)) {
        return JSON.stringify(data);
      }
    } catch {}
    return null;
  };

  try {
    const res = await fetch(url, { method: 'GET', redirect: 'follow' });
    const text = await res.text();
    const valid = tryParseBackup(text);
    if (valid) return valid;
  } catch {}

  try {
    const res = await CapacitorHttp.get({ url });
    const valid = tryParseBackup(res.data);
    if (valid) return valid;
  } catch {}

  return null;
}
