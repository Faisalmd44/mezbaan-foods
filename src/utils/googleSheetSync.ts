import { CapacitorHttp } from '@capacitor/core';
import { ReceiptData } from '../types';
import { exportAppDataJSON } from '../data/storage';

const SHEET_URL_KEY = 'mezbaan_google_sheet_url';

export function getGoogleSheetUrl(): string {
  return localStorage.getItem(SHEET_URL_KEY) || '';
}

export function setGoogleSheetUrl(url: string): void {
  localStorage.setItem(SHEET_URL_KEY, url.trim());
}

function buildCompactBackupJSON(): string {
  try {
    const raw = exportAppDataJSON();
    const parsed = JSON.parse(raw);
    // Strip large base64 data-URI images so Google Sheet cell 50k char limit never overflows
    if (Array.isArray(parsed.menuItems)) {
      parsed.menuItems = parsed.menuItems.map((item: any) => ({
        ...item,
        imageUrl: item.imageUrl && item.imageUrl.startsWith('data:') ? '' : item.imageUrl
      }));
    }
    const purchaseCatRaw = localStorage.getItem('mezbaan_purchase_catalog_v1');
    if (purchaseCatRaw) parsed.purchaseCatalog = JSON.parse(purchaseCatRaw);
    const purchaseLedgerRaw = localStorage.getItem('mezbaan_daily_purchase_ledger_v1');
    if (purchaseLedgerRaw) parsed.purchaseLedger = JSON.parse(purchaseLedgerRaw);
    const custKhataRaw = localStorage.getItem('mezbaan_customer_khata_tx');
    if (custKhataRaw) parsed.customerKhata = JSON.parse(custKhataRaw);
    const khataRaw = localStorage.getItem('mezbaan_staff_khata_entries');
    if (khataRaw) parsed.staffKhata = JSON.parse(khataRaw);
    const recRaw = localStorage.getItem('mezbaan_item_recipes_v1');
    const rawUnitsStr = localStorage.getItem('mezbaan_recipe_raw_units_v1');
    if (rawUnitsStr) parsed.recipeRawUnits = JSON.parse(rawUnitsStr);
    if (recRaw) parsed.itemRecipes = JSON.parse(recRaw);
    const salPayRaw = localStorage.getItem('mezbaan_staff_salary_payments');
    if (salPayRaw) parsed.salaryPayments = JSON.parse(salPayRaw);
    const attRaw = localStorage.getItem('mezbaan_staff_attendance');
    if (attRaw) {
      const attObj = JSON.parse(attRaw);
      parsed.attendance = attObj;
      // Also map attendance by normalized staff name so ID shifts after reinstall never lose records
      const staffList = Array.isArray(parsed.staff) ? parsed.staff : [];
      const idToName: Record<string, string> = {};
      for (const s of staffList) {
        if (s && s.id !== undefined && s.name) {
          idToName[String(s.id)] = String(s.name).trim().toLowerCase();
        }
      }
      const byName: Record<string, Record<string, string>> = {};
      for (const [dateKey, dayMap] of Object.entries(attObj || {})) {
        if (dayMap && typeof dayMap === 'object') {
          byName[dateKey] = {};
          for (const [sid, status] of Object.entries(dayMap as Record<string, string>)) {
            const sName = idToName[String(sid)];
            if (sName) byName[dateKey][sName] = status;
          }
        }
      }
      parsed.attendanceByName = byName;
    }
    return JSON.stringify(parsed);
  } catch {
    return exportAppDataJSON();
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
