import {
  Category,
  MenuItem,
  Staff,
  Bill,
  BillItem,
  BillWithItems,
  ReceiptData,
  PaymentMode,
  CartLine
} from '../types';
import { INITIAL_CATEGORIES, INITIAL_MENU_ITEMS, INITIAL_STAFF } from './initialData';
import { formatDateForBillId } from '../utils/format';
import { kv } from './persistence';
import { appendAudit, loadAuditLog } from '../audit/audit';
import { KEYS } from './keys';

const STORAGE_KEYS = KEYS;

/**
 * Room Database Versioning:
 * Bumped to v7 to synchronize rounded whole ₹10 menu item prices
 * across the entire MEZBAAN catalog.
 */
export const ROOM_DB_VERSION = 8;
export const DB_VERSION_KEY = KEYS.DB_VERSION;

/**
 * Seeds MEZBAAN's official menu (categories + menu items).
 *
 * SAFETY: this only ever writes the categories and menu-items keys.
 * It never touches bills, khata, purchases, staff or any other record.
 * The `destructive` flag is kept for call-site compatibility; seeding
 * always overwrites the menu and categories, which is what the
 * "Restore Official Menu" action asks for.
 */
export function seedMenu(_destructive: boolean = false): {
  categories: Category[];
  menuItems: MenuItem[];
} {
  const hadMenu = kv.getItem(STORAGE_KEYS.MENU_ITEMS) !== null;
  kv.setItem(STORAGE_KEYS.CATEGORIES, JSON.stringify(INITIAL_CATEGORIES));
  kv.setItem(STORAGE_KEYS.MENU_ITEMS, JSON.stringify(INITIAL_MENU_ITEMS));
  kv.setItem(DB_VERSION_KEY, ROOM_DB_VERSION.toString());
  if (hadMenu) appendAudit('menu.reset', { details: { items: INITIAL_MENU_ITEMS.length } });

  return {
    categories: INITIAL_CATEGORIES,
    menuItems: INITIAL_MENU_ITEMS
  };
}

/**
 * Non-destructive schema check, run before menu reads.
 *
 * - Fresh install (no menu/category data): seed the official menu.
 * - Existing data: never wiped. Renamed, deleted or custom menu items,
 *   missing images and old versions are all preserved as-is.
 * - Bills and every other ledger are never touched here.
 */
export function checkAndMigrateDatabase(): void {
  const currentVersion = parseInt(kv.getItem(DB_VERSION_KEY) || '0', 10);
  const storedCats = kv.getItem(STORAGE_KEYS.CATEGORIES);
  const storedItems = kv.getItem(STORAGE_KEYS.MENU_ITEMS);

  if (storedCats === null) {
    kv.setItem(STORAGE_KEYS.CATEGORIES, JSON.stringify(INITIAL_CATEGORIES));
  }
  if (storedItems === null) {
    kv.setItem(STORAGE_KEYS.MENU_ITEMS, JSON.stringify(INITIAL_MENU_ITEMS));
  }

  // Version 7 migration: Round all menu item prices to nearest whole ₹10
  if (currentVersion < 7) {
    if (storedItems) {
      try {
        const items: MenuItem[] = JSON.parse(storedItems);
        const updated = items.map((item) => ({
          ...item,
          price: Math.round(item.price / 10) * 10
        }));
        kv.setItem(STORAGE_KEYS.MENU_ITEMS, JSON.stringify(updated));
      } catch (err) {
        console.error('[Room DB] Error rounding stored menu prices:', err);
      }
    }
    kv.setItem(DB_VERSION_KEY, ROOM_DB_VERSION.toString());
  }
}

export const DEFAULT_GST_RATE = 5.0;

export function getGstEnabled(): boolean {
  const saved = kv.getItem(STORAGE_KEYS.GST_ENABLED) ?? kv.getItem(KEYS.GST_ENABLED_LEGACY);
  if (saved === null) return true; // Default to GST enabled
  return saved === 'true';
}

export function saveGstEnabled(enabled: boolean): void {
  const before = getGstEnabled();
  kv.setItem(STORAGE_KEYS.GST_ENABLED, enabled ? 'true' : 'false');
  kv.setItem(KEYS.GST_ENABLED_LEGACY, enabled ? 'true' : 'false');
  if (before !== enabled) appendAudit('settings.change', { target: 'gstEnabled', details: { from: before, to: enabled } });
  window.dispatchEvent(new CustomEvent('mezban_gst_enabled_changed', { detail: { enabled } }));
}

export function getGstRate(): number {
  const saved =
    kv.getItem(STORAGE_KEYS.GST_RATE) ??
    kv.getItem(KEYS.GST_RATE_LEGACY[0]) ??
    kv.getItem(KEYS.GST_RATE_LEGACY[1]) ??
    kv.getItem(KEYS.GST_RATE_LEGACY[2]);
  if (saved === null) return DEFAULT_GST_RATE;
  const num = parseFloat(saved);
  return isNaN(num) || num < 0 ? DEFAULT_GST_RATE : num;
}

export function saveGstRate(rate: number): void {
  const before = getGstRate();
  const clamped = Math.max(0, Math.min(100, Math.round(rate * 100) / 100));
  kv.setItem(STORAGE_KEYS.GST_RATE, clamped.toString());
  for (const legacyKey of KEYS.GST_RATE_LEGACY) kv.setItem(legacyKey, clamped.toString());
  if (before !== clamped) appendAudit('settings.change', { target: 'gstRate', details: { from: before, to: clamped } });
  window.dispatchEvent(new CustomEvent('mezban_gst_rate_changed', { detail: { rate: clamped } }));
}

export const DEFAULT_GSTIN = '07AAAAA0000A1Z5';

export function getRestaurantGstin(): string {
  const saved = kv.getItem(STORAGE_KEYS.GSTIN) ?? kv.getItem(KEYS.GSTIN_LEGACY);
  return saved !== null ? saved : DEFAULT_GSTIN;
}

export function saveRestaurantGstin(gstin: string): void {
  const before = getRestaurantGstin();
  const trimmed = gstin.trim().toUpperCase();
  kv.setItem(STORAGE_KEYS.GSTIN, trimmed);
  kv.setItem(KEYS.GSTIN_LEGACY, trimmed);
  if (before !== trimmed) appendAudit('settings.change', { target: 'gstin', details: { from: before, to: trimmed } });
  window.dispatchEvent(new CustomEvent('mezban_gstin_changed', { detail: { gstin: trimmed } }));
}

export function getCategories(): Category[] {
  checkAndMigrateDatabase();
  const data = kv.getItem(STORAGE_KEYS.CATEGORIES);
  if (!data) {
    kv.setItem(STORAGE_KEYS.CATEGORIES, JSON.stringify(INITIAL_CATEGORIES));
    return INITIAL_CATEGORIES;
  }
  return JSON.parse(data);
}

export function getMenuItems(): MenuItem[] {
  checkAndMigrateDatabase();
  const data = kv.getItem(STORAGE_KEYS.MENU_ITEMS);
  if (!data) {
    kv.setItem(STORAGE_KEYS.MENU_ITEMS, JSON.stringify(INITIAL_MENU_ITEMS));
    return INITIAL_MENU_ITEMS;
  }
  const parsed: MenuItem[] = JSON.parse(data);
  const initialMap = new Map(INITIAL_MENU_ITEMS.map((i) => [i.id, i.stockQuantity ?? 15]));
  let hasMissing = false;
  const validated = parsed.map((item) => {
    let updated = item;
    // Enforce nearest whole ₹10 rounding
    const roundedPrice = Math.round(item.price / 10) * 10;
    if (item.price !== roundedPrice) {
      hasMissing = true;
      updated = { ...updated, price: roundedPrice };
    }
    if (item.stockQuantity === undefined) {
      hasMissing = true;
      updated = {
        ...updated,
        stockQuantity: initialMap.get(item.id) ?? 15
      };
    }
    return updated;
  });
  if (hasMissing) {
    saveMenuItems(validated);
  }
  return validated;
}

export function saveMenuItems(items: MenuItem[]): void {
  kv.setItem(STORAGE_KEYS.MENU_ITEMS, JSON.stringify(items));
}

export const DEFAULT_LOW_STOCK_THRESHOLD = 5;

export function getLowStockThreshold(): number {
  const val = kv.getItem(STORAGE_KEYS.LOW_STOCK_THRESHOLD);
  if (!val) return DEFAULT_LOW_STOCK_THRESHOLD;
  const num = parseInt(val, 10);
  return isNaN(num) || num < 1 ? DEFAULT_LOW_STOCK_THRESHOLD : num;
}

export function saveLowStockThreshold(threshold: number): void {
  const before = getLowStockThreshold();
  kv.setItem(STORAGE_KEYS.LOW_STOCK_THRESHOLD, threshold.toString());
  if (before !== threshold) appendAudit('settings.change', { target: 'lowStockThreshold', details: { from: before, to: threshold } });
}

export function getStaffList(): Staff[] {
  const data = kv.getItem(STORAGE_KEYS.STAFF);
  if (!data) {
    kv.setItem(STORAGE_KEYS.STAFF, JSON.stringify(INITIAL_STAFF));
    return INITIAL_STAFF;
  }
  return JSON.parse(data);
}

export function saveStaffList(staff: Staff[]): void {
  kv.setItem(STORAGE_KEYS.STAFF, JSON.stringify(staff));
}

export function getCurrentStaffId(): number {
  const data = kv.getItem(STORAGE_KEYS.CURRENT_STAFF_ID);
  return data ? parseInt(data, 10) : 1;
}

export function saveCurrentStaffId(id: number): void {
  kv.setItem(STORAGE_KEYS.CURRENT_STAFF_ID, id.toString());
}

export function generateSampleWeeklyBills(): BillWithItems[] {
  const now = new Date();
  const currentDay = now.getDay(); // 0 is Sun, 1 is Mon...
  const diffToMonday = currentDay === 0 ? -6 : 1 - currentDay;
  const monday = new Date(now);
  monday.setDate(now.getDate() + diffToMonday);
  monday.setHours(0, 0, 0, 0);

  const sampleBills: BillWithItems[] = [];
  const items = INITIAL_MENU_ITEMS;

  // Generate 2-4 orders per day from Monday up to today with valid MEZBAAN item IDs (1..31)
  const daysCount = currentDay === 0 ? 7 : currentDay;
  const dailyPlans = [
    { dayOffset: 0, orders: [{ items: [1, 21, 26], mode: 'CASH', staff: 'Cashier 1', hour: 12, min: 20 }, { items: [6, 25], mode: 'UPI', staff: 'Cashier 2', hour: 14, min: 45 }, { items: [11, 22, 26], mode: 'UPI', staff: 'Cashier 1', hour: 20, min: 10 }] },
    { dayOffset: 1, orders: [{ items: [3, 22, 27], mode: 'UPI', staff: 'Cashier 1', hour: 13, min: 15 }, { items: [9, 21, 25], mode: 'CASH', staff: 'Admin', hour: 16, min: 30 }, { items: [16, 23], mode: 'UPI', staff: 'Cashier 2', hour: 19, min: 50 }, { items: [17, 26], mode: 'CASH', staff: 'Cashier 1', hour: 21, min: 15 }] },
    { dayOffset: 2, orders: [{ items: [4, 21], mode: 'CASH', staff: 'Cashier 2', hour: 12, min: 30 }, { items: [7, 25], mode: 'UPI', staff: 'Cashier 1', hour: 15, min: 10 }, { items: [14, 22, 27], mode: 'UPI', staff: 'Cashier 2', hour: 19, min: 40 }] },
    { dayOffset: 3, orders: [{ items: [2, 21, 26], mode: 'UPI', staff: 'Cashier 1', hour: 13, min: 40 }, { items: [1, 28], mode: 'CASH', staff: 'Cashier 1', hour: 17, min: 25 }, { items: [10, 23, 31], mode: 'UPI', staff: 'Admin', hour: 20, min: 35 }] },
    { dayOffset: 4, orders: [{ items: [5, 22, 25], mode: 'CASH', staff: 'Cashier 2', hour: 13, min: 10 }, { items: [8, 26], mode: 'UPI', staff: 'Cashier 1', hour: 18, min: 20 }, { items: [13, 14, 30], mode: 'UPI', staff: 'Cashier 2', hour: 20, min: 50 }, { items: [18, 29], mode: 'CASH', staff: 'Admin', hour: 21, min: 40 }] },
    { dayOffset: 5, orders: [{ items: [9, 23, 26], mode: 'UPI', staff: 'Cashier 1', hour: 14, min: 15 }, { items: [1, 2, 21, 25], mode: 'CASH', staff: 'Cashier 1', hour: 18, min: 30 }, { items: [11, 15, 22, 26], mode: 'UPI', staff: 'Cashier 2', hour: 21, min: 10 }] },
    { dayOffset: 6, orders: [{ items: [4, 5, 26], mode: 'UPI', staff: 'Admin', hour: 13, min: 15 }, { items: [5, 23, 31], mode: 'CASH', staff: 'Cashier 2', hour: 18, min: 50 }] }
  ];

  let billCounter = 10;
  for (let d = 0; d < Math.min(daysCount, dailyPlans.length); d++) {
    const plan = dailyPlans[d];
    if (!plan) continue;
    const dayDate = new Date(monday);
    dayDate.setDate(monday.getDate() + plan.dayOffset);

    for (const ord of plan.orders) {
      billCounter++;
      const orderDate = new Date(dayDate);
      orderDate.setHours(ord.hour, ord.min, 0, 0);
      const timestamp = orderDate.getTime();
      const billId = timestamp + billCounter;

      const orderItems: BillItem[] = ord.items.map((itId, idx) => {
        const found = items.find(i => i.id === itId) || items[0];
        return {
          id: billId + idx + 1,
          billId,
          itemId: found.id,
          itemName: found.name,
          quantity: 1,
          unitPrice: found.price,
          lineTotal: found.price
        };
      });

      const subtotal = orderItems.reduce((acc, i) => acc + i.lineTotal, 0);
      const taxRate = 5.0;
      const taxAmount = Math.round((subtotal * 0.05) * 100) / 100;
      const totalAmount = Math.round((subtotal + taxAmount) * 100) / 100;
      const paymentMode = ord.mode as PaymentMode;

      const dateStr = `${orderDate.getFullYear()}${String(orderDate.getMonth() + 1).padStart(2, '0')}${String(orderDate.getDate()).padStart(2, '0')}`;
      const bill: Bill = {
        id: billId,
        billNumber: `MZB-${dateStr}-${String(billCounter).padStart(4, '0')}`,
        timestamp,
        subtotal,
        taxRate,
        taxAmount,
        discountAmount: 0,
        totalAmount,
        paymentMode,
        cashReceived: paymentMode === 'CASH' ? Math.ceil(totalAmount / 50) * 50 : null,
        changeGiven: paymentMode === 'CASH' ? (Math.ceil(totalAmount / 50) * 50) - totalAmount : null,
        staffName: ord.staff,
        itemCount: orderItems.length,
        gstin: DEFAULT_GSTIN
      };

      sampleBills.push({ bill, items: orderItems });
    }
  }

  sampleBills.sort((a, b) => b.bill.timestamp - a.bill.timestamp);
  return sampleBills;
}

function repairBillTimestamp(entry: any): any {
  const b = entry.bill ? entry.bill : entry;
  const bn = String(b.billNumber || "");
  const m = bn.match(/^(?:MZB|KHT)-(\d{4})(\d{2})(\d{2})-/);
  if (m) {
    const y = parseInt(m[1], 10);
    const mo = parseInt(m[2], 10) - 1;
    const d = parseInt(m[3], 10);
    const cur = new Date(Number(b.timestamp) || Date.now());
    if (cur.getFullYear() !== y || cur.getMonth() !== mo || cur.getDate() !== d) {
      const fixed = new Date(y, mo, d, cur.getHours() || 12, cur.getMinutes() || 0, cur.getSeconds() || 0).getTime();
      if (entry.bill) {
        return { ...entry, bill: { ...entry.bill, timestamp: fixed } };
      }
      return { ...entry, timestamp: fixed };
    }
  }
  return entry;
}

function deduplicateBills(list: any[]): BillWithItems[] {
  if (!Array.isArray(list)) return [];
  const map = new Map<string, BillWithItems>();
  for (const rawEntry of list) {
    if (!rawEntry) continue;
    const wrapped = rawEntry.bill
      ? rawEntry
      : {
          bill: {
            id: rawEntry.id || Date.now(),
            billNumber: rawEntry.billNumber || `BILL-${Date.now()}`,
            timestamp: Number(rawEntry.timestamp) || Date.now(),
            subtotal: Number(rawEntry.subtotal ?? rawEntry.totalAmount) || 0,
            taxRate: Number(rawEntry.taxRate) || 0,
            taxAmount: Number(rawEntry.taxAmount) || 0,
            discountAmount: Number(rawEntry.discountAmount) || 0,
            totalAmount: Number(rawEntry.totalAmount) || 0,
            paymentMode: rawEntry.paymentMode || "CASH",
            cashReceived: rawEntry.cashReceived ?? null,
            changeGiven: rawEntry.changeGiven ?? null,
            staffName: rawEntry.staffName || "Admin",
            customerName: rawEntry.customerName,
            itemCount: Array.isArray(rawEntry.items) ? rawEntry.items.length : 1,
            gstin: rawEntry.gstin || ""
          },
          items: Array.isArray(rawEntry.items)
            ? rawEntry.items.map((it: any, idx: number) => ({
                id: it.id || Date.now() + idx,
                billId: rawEntry.id || Date.now(),
                itemId: it.itemId || 0,
                itemName: it.itemName || it.name || "Item",
                unitPrice: Number(it.unitPrice) || 0,
                quantity: Number(it.quantity ?? it.qty) || 1,
                lineTotal: Number(it.lineTotal) || 0
              }))
            : []
        };
    const entry = repairBillTimestamp(wrapped);
    const bObj = entry.bill;
    const key = String(bObj.billNumber || bObj.id || "").trim();
    if (!key) continue;
    if (!map.has(key)) {
      map.set(key, entry);
    }
  }
  return Array.from(map.values()).sort((a, b) => {
    const ta = Number((a.bill ? a.bill.timestamp : (a as any).timestamp) || 0);
    const tb = Number((b.bill ? b.bill.timestamp : (b as any).timestamp) || 0);
    return tb - ta;
  });
}

export function deleteBillRecord(billNumberOrId: string): BillWithItems[] {
  const target = String(billNumberOrId || "").trim();
  const all = getBills();
  const removed = all.filter((entry) => String(entry.bill?.billNumber || '') === target || String(entry.bill?.id || '') === target);
  const updated = all.filter((entry) => {
    const b = entry.bill ? entry.bill : (entry as any);
    return String(b.billNumber || "") !== target && String(b.id || "") !== target;
  });
  kv.setItem(STORAGE_KEYS.BILLS, JSON.stringify(updated));
  for (const r of removed) {
    appendAudit('bill.delete', { target: r.bill.billNumber, amount: r.bill.totalAmount, details: { paymentMode: r.bill.paymentMode, customer: r.bill.customerName } });
  }
  window.dispatchEvent(new CustomEvent("mezbaan-bills-updated", { detail: updated }));
  return updated;
}

/**
 * Records a customer khata payment (JAMA) as a sales bill, so the money
 * received shows in Sales. Moved unchanged from SalesScreen, except the
 * random KHT number is now re-drawn if it already exists: bills are
 * de-duplicated by number, so a repeat would have hidden one of them.
 */
export function createKhataRecoveryBill(
  customerName: string,
  amount: number,
  paymentMode: PaymentMode,
  dateStr?: string
): BillWithItems[] {
  const billsList = getBills();
  const dObj = dateStr ? new Date(`${dateStr}T${new Date().toTimeString().slice(0, 8)}`) : new Date();
  const ts = isNaN(dObj.getTime()) ? Date.now() : dObj.getTime();
  const ymd = dateStr ? dateStr.replace(/-/g, '') : formatDateForBillId();
  const existing = new Set(billsList.map((b) => b.bill.billNumber));
  let billNumber = '';
  for (let attempt = 0; attempt < 50 && (!billNumber || existing.has(billNumber)); attempt++) {
    billNumber = `KHT-${ymd}-${String(Math.floor(1000 + Math.random() * 9000))}`;
  }
  for (let n = 1; existing.has(billNumber); n++) {
    billNumber = `KHT-${ymd}-${Date.now()}-${n}`;
  }
  const kId = Date.now();
  const khataBill: BillWithItems = {
    bill: {
      id: kId,
      billNumber,
      timestamp: ts,
      customerName,
      subtotal: amount,
      discountAmount: 0,
      taxRate: 0,
      taxAmount: 0,
      totalAmount: amount,
      paymentMode,
      cashReceived: paymentMode === 'CASH' ? amount : null,
      changeGiven: paymentMode === 'CASH' ? 0 : null,
      staffName: 'Admin',
      itemCount: 1,
      gstin: ''
    },
    items: [
      {
        id: kId + 1,
        billId: kId,
        itemId: 99999,
        itemName: `Khata Recovery (${customerName})`,
        unitPrice: amount,
        quantity: 1,
        lineTotal: amount
      }
    ]
  };
  billsList.unshift(khataBill);
  kv.setItem(STORAGE_KEYS.BILLS, JSON.stringify(billsList));
  appendAudit('bill.create', { target: billNumber, amount, details: { paymentMode, kind: 'khata-payment', customer: customerName } });
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('mezbaan-bills-updated', { detail: billsList }));
  }
  return billsList;
}

export function getBills(): BillWithItems[] {
  try {
    const data = kv.getItem(STORAGE_KEYS.BILLS);
    if (!data) {
      return [];
    }
    const parsed = JSON.parse(data);
    return deduplicateBills(parsed);
  } catch (e) {
    console.error("Failed to load bills from storage", e);
    return [];
  }
}

export function generateNextBillNumber(): string {
  const today = formatDateForBillId();
  const key = `${STORAGE_KEYS.DAILY_COUNTER_PREFIX}${today}`;
  const storedCount = parseInt(kv.getItem(key) || '0', 10) || 0;
  const prefix = `MZB-${today}-`;
  let maxExisting = 0;
  for (const entry of getBills()) {
    const bn = String((entry.bill ? entry.bill.billNumber : (entry as any).billNumber) || "");
    if (bn.startsWith(prefix)) {
      const seq = parseInt(bn.slice(prefix.length), 10);
      if (!isNaN(seq) && seq > maxExisting) maxExisting = seq;
    }
  }
  const nextCount = Math.max(storedCount, maxExisting) + 1;
  kv.setItem(key, nextCount.toString());
  return `${prefix}${nextCount.toString().padStart(4, '0')}`;
}

export function createBillTransaction(
  subtotal: number,
  taxRate: number,
  taxAmount: number,
  discountAmount: number,
  totalAmount: number,
  paymentMode: PaymentMode,
  cashReceived: number | null,
  changeGiven: number | null,
  staffName: string,
  cartLines: CartLine[],
  customerName?: string
): ReceiptData {
  const billNumber = generateNextBillNumber();
  const timestamp = Date.now();
  const billId = timestamp;
  const currentGstin = getRestaurantGstin();

  const bill = {
    id: billId,
    billNumber,
    timestamp,
    subtotal,
    taxRate,
    taxAmount,
    discountAmount,
    totalAmount,
    paymentMode,
    cashReceived,
    changeGiven,
    staffName,
    customerName: customerName?.trim() || undefined,
    itemCount: cartLines.reduce((acc, line) => acc + line.quantity, 0),
    gstin: currentGstin
  };

  const billItems = cartLines.map((line, index) => ({
    id: timestamp + index + 1,
    billId,
    itemId: line.itemId,
    itemName: line.name,
    quantity: line.quantity,
    unitPrice: line.unitPrice,
    lineTotal: line.lineTotal
  }));

  const allBills = getBills();
  allBills.unshift({ bill, items: billItems });
  kv.setItem(STORAGE_KEYS.BILLS, JSON.stringify(allBills));
  appendAudit('bill.create', {
    target: billNumber,
    amount: totalAmount,
    details: { paymentMode, items: bill.itemCount, discount: discountAmount, tax: taxAmount, customer: bill.customerName }
  });

  return {
    billNumber,
    timestampMillis: timestamp,
    lines: cartLines.map(line => ({
      name: line.name,
      qty: line.quantity,
      unitPrice: line.unitPrice,
      lineTotal: line.lineTotal
    })),
    subtotal,
    taxRate,
    taxAmount,
    discountAmount,
    total: totalAmount,
    paymentMode,
    cashReceived,
    changeGiven,
    staffName,
    customerName: customerName?.trim() || undefined,
    gstin: currentGstin
  };
}

// --- DATA BACKUP & RESTORE UTILITIES ---

/**
 * Every ledger / business-data key that lives outside storage.ts.
 * Field names match the Google Sheet backup payload so file backups
 * and Sheet backups share one format.
 */
const BACKUP_DATA_KEYS: Record<string, { key: string; kind: 'array' | 'object' | 'string' }> = {
  purchaseCatalog: { key: KEYS.PURCHASE_CATALOG, kind: 'array' },
  purchaseLedger: { key: KEYS.PURCHASE_LEDGER, kind: 'object' },
  customerKhata: { key: KEYS.CUSTOMER_KHATA, kind: 'array' },
  staffKhata: { key: KEYS.STAFF_KHATA, kind: 'array' },
  itemRecipes: { key: KEYS.ITEM_RECIPES, kind: 'object' },
  recipeRawUnits: { key: KEYS.RECIPE_RAW_UNITS, kind: 'array' },
  salaryPayments: { key: KEYS.SALARY_PAYMENTS, kind: 'array' },
  attendance: { key: KEYS.ATTENDANCE, kind: 'object' },
  profitOverheadByMonth: { key: KEYS.OVERHEAD_BY_MONTH, kind: 'object' },
  profitOverheadLegacy: { key: KEYS.OVERHEAD_LEGACY, kind: 'string' },
  refunds: { key: KEYS.REFUNDS, kind: 'array' },
  expenses: { key: KEYS.EXPENSES, kind: 'array' },
  suppliers: { key: KEYS.SUPPLIERS, kind: 'array' },
  supplierPayments: { key: KEYS.SUPPLIER_PAYMENTS, kind: 'array' },
  dayClosings: { key: KEYS.DAY_CLOSINGS, kind: 'array' },
  stockMoves: { key: KEYS.STOCK_MOVES, kind: 'array' },
  menuAliases: { key: KEYS.MENU_ALIASES, kind: 'object' }
};

export const BACKUP_FORMAT_VERSION = 2;

function readStoredValue(key: string, kind: 'array' | 'object' | 'string'): unknown {
  const raw = kv.getItem(key);
  if (raw === null) return undefined;
  if (kind === 'string') return raw;
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function matchesKind(v: unknown, kind: 'array' | 'object' | 'string'): boolean {
  if (kind === 'array') return Array.isArray(v);
  if (kind === 'object') return isPlainObject(v);
  return typeof v === 'string';
}

function buildAttendanceByName(
  attendance: unknown,
  staff: Staff[]
): Record<string, Record<string, string>> | undefined {
  if (!isPlainObject(attendance)) return undefined;
  const idToName: Record<string, string> = {};
  for (const s of staff) {
    if (s && s.id !== undefined && s.name) idToName[String(s.id)] = String(s.name).trim().toLowerCase();
  }
  const byName: Record<string, Record<string, string>> = {};
  for (const [dateKey, dayMap] of Object.entries(attendance)) {
    if (!isPlainObject(dayMap)) continue;
    byName[dateKey] = {};
    for (const [sid, status] of Object.entries(dayMap)) {
      const name = idToName[String(sid)];
      if (name && typeof status === 'string') byName[dateKey][name] = status;
    }
  }
  return byName;
}

/**
 * Full backup of all business data on this device:
 * menu, categories, staff, bills, GST settings, low-stock threshold,
 * customer khata, staff khata, salary payments, attendance,
 * purchases, recipes and monthly overheads.
 */
export function exportAppDataJSON(): string {
  // PINs are never exported: no plain `pin`, and credentials are stored elsewhere.
  const staff = getStaffList().map((s) => {
    const { pin: _pin, ...rest } = s;
    return rest as Staff;
  });
  const payload: Record<string, unknown> = {
    version: BACKUP_FORMAT_VERSION,
    exportedAt: new Date().toISOString(),
    categories: getCategories(),
    menuItems: getMenuItems(),
    staff,
    bills: getBills(),
    gstEnabled: getGstEnabled(),
    gstRate: getGstRate(),
    gstin: getRestaurantGstin(),
    lowStockThreshold: getLowStockThreshold()
  };
  for (const [field, { key, kind }] of Object.entries(BACKUP_DATA_KEYS)) {
    const value = readStoredValue(key, kind);
    if (value !== undefined) payload[field] = value;
  }
  const byName = buildAttendanceByName(payload.attendance, staff);
  if (byName) payload.attendanceByName = byName;
  // Read-only copy of the audit log. Restore never writes it back.
  payload.auditLog = loadAuditLog();
  return JSON.stringify(payload, null, 2);
}

export interface RestoreResult {
  ok: boolean;
  /** Exact reason the restore was refused or failed (ok = false). */
  error?: string;
  /** Fields that were skipped or converted; the rest was restored. */
  warnings: string[];
  /** Backup fields that were restored. */
  restored: string[];
}

/** Short description of a value's type, for error messages. */
function describeValue(v: unknown): string {
  if (v === null) return 'empty (null)';
  if (Array.isArray(v)) return `a list (${v.length} items)`;
  if (typeof v === 'object') {
    const keys = Object.keys(v as object);
    return keys.length ? `an object with fields: ${keys.slice(0, 6).join(', ')}${keys.length > 6 ? ', …' : ''}` : 'an empty object';
  }
  if (typeof v === 'string') return `text (${v.length} characters)`;
  return `${typeof v === 'number' ? 'a number' : typeof v === 'boolean' ? 'true/false' : typeof v} (${String(v)})`;
}

const KIND_LABEL = { array: 'a list', object: 'an object', string: 'text' } as const;

type FieldCheck = { status: 'skip'; warning?: string } | { status: 'ok'; value: unknown; warning?: string } | { status: 'error'; error: string };

/**
 * Checks one data field. null / "" = not in backup (skipped, device data kept).
 * Lists/objects saved as JSON text (common after a Google Sheet round trip) are parsed.
 */
function checkField(field: string, value: unknown, kind: 'array' | 'object' | 'string'): FieldCheck {
  if (value === undefined) return { status: 'skip' };
  if (value === null || value === '') {
    return { status: 'skip', warning: `"${field}" was empty in the backup, so it was skipped (device data kept)` };
  }
  if (matchesKind(value, kind)) return { status: 'ok', value };
  if (kind === 'string' && typeof value === 'number' && isFinite(value)) return { status: 'ok', value: String(value) };
  // An empty record map (attendance, purchases, recipes…) often comes back as
  // an empty list [] after a Google Sheet / JSON round trip. Nothing is lost
  // by reading it as an empty map, so it no longer blocks the whole restore.
  if (kind === 'object' && Array.isArray(value) && value.length === 0) {
    return { status: 'ok', value: {} };
  }
  if (typeof value === 'string' && kind !== 'string') {
    try {
      const parsed = JSON.parse(value);
      if (matchesKind(parsed, kind)) return { status: 'ok', value: parsed, warning: `"${field}" was stored as text; it was read as ${KIND_LABEL[kind]}` };
      if (kind === 'object' && Array.isArray(parsed) && parsed.length === 0) {
        return { status: 'ok', value: {} };
      }
    } catch {
      // fall through to the error below
    }
  }
  return { status: 'error', error: `"${field}" should be ${KIND_LABEL[kind]}, but the backup has ${describeValue(value)}` };
}

function toBoolean(v: unknown): boolean | undefined {
  if (typeof v === 'boolean') return v;
  if (v === 1 || v === 0) return v === 1;
  if (typeof v === 'string' && /^(true|false)$/i.test(v.trim())) return v.trim().toLowerCase() === 'true';
  return undefined;
}

function toNumber(v: unknown): number | undefined {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  return typeof n === 'number' && isFinite(n) ? n : undefined;
}

/**
 * Restores a backup (file export or Google Sheet backup, any version).
 *
 * Atomic: the whole backup is checked first. If a data field (bills, menu,
 * khata, …) has the wrong structure, nothing is written and `error` says
 * exactly which field and why. Settings with an unreadable value (GST on/off,
 * GST rate, GSTIN, low-stock threshold) are skipped with a warning instead
 * of blocking the restore of business data. If a write fails part-way
 * (e.g. storage full), every key is rolled back to its value before.
 *
 * Fields missing (or empty) in the backup are left unchanged on the device.
 */
export function restoreAppDataJSON(jsonStr: string): RestoreResult {
  const warnings: string[] = [];
  const restored: string[] = [];
  const fail = (error: string): RestoreResult => {
    console.error(`Restore rejected: ${error}`);
    appendAudit('data.restore.failed', { details: { error } });
    return { ok: false, error, warnings, restored: [] };
  };

  let data: unknown;
  try {
    data = JSON.parse(jsonStr);
  } catch (e: any) {
    return fail(`the backup is not valid JSON (${e?.message || e})`);
  }
  if (!isPlainObject(data)) return fail(`the backup should be an object, but it is ${describeValue(data)}`);

  // 1. Check everything and build the full write plan before touching storage.
  const plan = new Map<string, string>();

  const arrayFields: [string, string][] = [
    ['categories', STORAGE_KEYS.CATEGORIES],
    ['menuItems', STORAGE_KEYS.MENU_ITEMS],
    ['staff', STORAGE_KEYS.STAFF],
    ['bills', STORAGE_KEYS.BILLS]
  ];
  const resolved: Record<string, unknown> = {};
  for (const [field, key] of arrayFields) {
    const c = checkField(field, data[field], 'array');
    if (c.status === 'error') return fail(c.error);
    if (c.warning) warnings.push(c.warning);
    if (c.status === 'ok') {
      resolved[field] = c.value;
      plan.set(key, JSON.stringify(field === 'bills' ? deduplicateBills(c.value as unknown[]) : c.value));
      restored.push(field);
    }
  }

  let restoredGstEnabled: boolean | undefined;
  if (data.gstEnabled !== undefined && data.gstEnabled !== null) {
    restoredGstEnabled = toBoolean(data.gstEnabled);
    if (restoredGstEnabled === undefined) {
      warnings.push(`"gstEnabled" should be true/false, but the backup has ${describeValue(data.gstEnabled)}; GST on/off was not changed`);
    } else {
      const v = restoredGstEnabled ? 'true' : 'false';
      plan.set(STORAGE_KEYS.GST_ENABLED, v);
      plan.set(KEYS.GST_ENABLED_LEGACY, v);
      restored.push('gstEnabled');
    }
  }
  let restoredGstRate: number | undefined;
  if (data.gstRate !== undefined && data.gstRate !== null && data.gstRate !== '') {
    const n = toNumber(data.gstRate);
    if (n === undefined) {
      warnings.push(`"gstRate" should be a number, but the backup has ${describeValue(data.gstRate)}; GST rate was not changed`);
    } else {
      restoredGstRate = Math.max(0, Math.min(100, Math.round(n * 100) / 100));
      const v = restoredGstRate.toString();
      for (const k of [STORAGE_KEYS.GST_RATE, ...KEYS.GST_RATE_LEGACY]) plan.set(k, v);
      restored.push('gstRate');
    }
  }
  let restoredGstin: string | undefined;
  if (data.gstin !== undefined && data.gstin !== null) {
    if (typeof data.gstin !== 'string' && typeof data.gstin !== 'number') {
      warnings.push(`"gstin" should be text, but the backup has ${describeValue(data.gstin)}; GSTIN was not changed`);
    } else {
      restoredGstin = String(data.gstin).trim().toUpperCase();
      plan.set(STORAGE_KEYS.GSTIN, restoredGstin);
      plan.set(KEYS.GSTIN_LEGACY, restoredGstin);
      restored.push('gstin');
    }
  }
  if (data.lowStockThreshold !== undefined && data.lowStockThreshold !== null && data.lowStockThreshold !== '') {
    const n = toNumber(data.lowStockThreshold);
    if (n === undefined || n < 1) {
      warnings.push(`"lowStockThreshold" should be a number of at least 1, but the backup has ${describeValue(data.lowStockThreshold)}; it was not changed`);
    } else {
      plan.set(STORAGE_KEYS.LOW_STOCK_THRESHOLD, String(Math.floor(n)));
      restored.push('lowStockThreshold');
    }
  }

  for (const [field, { key, kind }] of Object.entries(BACKUP_DATA_KEYS)) {
    if (field === 'attendance') continue; // merged with attendanceByName below
    const c = checkField(field, data[field], kind);
    if (c.status === 'error') return fail(c.error);
    if (c.warning) warnings.push(c.warning);
    if (c.status === 'ok') {
      plan.set(key, kind === 'string' ? String(c.value) : JSON.stringify(c.value));
      restored.push(field);
    }
  }

  // Attendance: keep ID-keyed records, and fill in name-keyed records
  // (Sheet backups) by matching staff names. Uses the restored staff list
  // when the backup has one, otherwise the staff currently on the device.
  const att = checkField('attendance', data.attendance, 'object');
  if (att.status === 'error') return fail(att.error);
  if (att.warning) warnings.push(att.warning);
  const attByName = checkField('attendanceByName', data.attendanceByName, 'object');
  if (attByName.status === 'error') return fail(attByName.error);
  if (attByName.warning) warnings.push(attByName.warning);
  if (att.status === 'ok' || attByName.status === 'ok') {
    const restoredAtt: Record<string, Record<string, unknown>> = {};
    if (att.status === 'ok') {
      for (const [dateKey, dayMap] of Object.entries(att.value as Record<string, unknown>)) {
        if (isPlainObject(dayMap)) restoredAtt[dateKey] = { ...dayMap };
      }
    }
    if (attByName.status === 'ok') {
      const staffForMapping: Staff[] = Array.isArray(resolved.staff) ? (resolved.staff as Staff[]) : getStaffList();
      const nameToId: Record<string, number> = {};
      for (const s of staffForMapping) {
        if (s && s.name && s.id !== undefined) nameToId[String(s.name).trim().toLowerCase()] = Number(s.id);
      }
      for (const [dateKey, nameMap] of Object.entries(attByName.value as Record<string, unknown>)) {
        if (!isPlainObject(nameMap)) continue;
        if (!restoredAtt[dateKey]) restoredAtt[dateKey] = {};
        for (const [name, status] of Object.entries(nameMap)) {
          const id = nameToId[String(name).trim().toLowerCase()];
          if (id !== undefined) restoredAtt[dateKey][String(id)] = status;
        }
      }
    }
    plan.set(BACKUP_DATA_KEYS.attendance.key, JSON.stringify(restoredAtt));
    restored.push('attendance');
  }

  if (plan.size === 0) {
    const fields = Object.keys(data);
    return fail(`no Mezbaan data found in the backup (fields present: ${fields.length ? fields.slice(0, 10).join(', ') : 'none'})`);
  }

  // 2. Snapshot current values, then write. Roll back on any failure.
  const snapshot = new Map<string, string | null>();
  for (const key of plan.keys()) snapshot.set(key, kv.getItem(key));
  let writingKey = '';
  try {
    for (const [key, value] of plan) {
      writingKey = key;
      kv.setItem(key, value);
    }
  } catch (e: any) {
    console.error('Restore failed while writing; rolling back all changes', e);
    const rollbackFailed: string[] = [];
    for (const [key, previous] of snapshot) {
      try {
        if (previous === null) kv.removeItem(key);
        else kv.setItem(key, previous);
      } catch (rollbackErr) {
        console.error(`Rollback failed for ${key}`, rollbackErr);
        rollbackFailed.push(key);
      }
    }
    const size = Math.round((plan.get(writingKey)?.length ?? 0) / 1024);
    appendAudit('data.restore.failed', { details: { error: `could not save ${writingKey}` } });
    return {
      ok: false,
      error: `could not save "${writingKey}" (${size} KB): ${e?.message || e}${rollbackFailed.length ? ` — could not undo: ${rollbackFailed.join(', ')}` : ''}`,
      warnings,
      restored: []
    };
  }

  // 3. Notify listeners, as the individual save* functions do.
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    if (restoredGstEnabled !== undefined) {
      window.dispatchEvent(new CustomEvent('mezban_gst_enabled_changed', { detail: { enabled: restoredGstEnabled } }));
    }
    if (restoredGstRate !== undefined) {
      window.dispatchEvent(new CustomEvent('mezban_gst_rate_changed', { detail: { rate: restoredGstRate } }));
    }
    if (restoredGstin !== undefined) {
      window.dispatchEvent(new CustomEvent('mezban_gstin_changed', { detail: { gstin: restoredGstin } }));
    }
  }
  appendAudit('data.restore', { details: { restored, warnings: warnings.length } });
  // Phase 4a: the restored records decide how khata sales are counted
  // (worked out again on next use; old-style data waits for the Admin's conversion).
  try {
    kv.removeItem(KEYS.KHATA_REVENUE_MODE);
  } catch {
    // ignore
  }
  return { ok: true, warnings, restored };
}

/** Boolean form of restoreAppDataJSON (kept for existing callers). */
export function importAppDataJSON(jsonStr: string): boolean {
  return restoreAppDataJSON(jsonStr).ok;
}
