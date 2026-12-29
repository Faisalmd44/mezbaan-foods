// Shared fixtures for the SQLite tests.
import { storage } from './browserEnv';
import assert from 'node:assert/strict';
import { NodeSqliteDriver } from './nodeSqliteDriver';
import { kv, onStorageWrite } from '../../src/data/persistence';
import { KEYS } from '../../src/data/keys';
import type { BootDeps, MirrorStatus } from '../../src/data/sqlite/importFlow';
import { SqliteMirror, snapshotDoc } from '../../src/data/sqlite/mirror';
import { exportAppDataJSON } from '../../src/data/storage';

export const quiet = { info() {}, warn() {}, error() {} };

export function bill(no: string, ts: number, total: number, items = 1) {
  return {
    bill: { id: ts, billNumber: no, timestamp: ts, subtotal: total, taxRate: 5, taxAmount: Math.round(total * 5) / 100,
      discountAmount: 0, totalAmount: total, paymentMode: 'CASH', cashReceived: null, changeGiven: null, staffName: 'Admin', itemCount: items },
    items: Array.from({ length: items }, (_, i) => ({ id: ts + i + 1, billId: ts, itemId: i + 1, itemName: `Item ${i + 1}`,
      quantity: 1, unitPrice: total / items, lineTotal: total / items }))
  };
}

/** A device with every kind of data, including the awkward cases found in real data. */
export function populateDevice() {
  const big = 'data:image/jpeg;base64,' + 'A'.repeat(950_000); // > 2 chunks
  storage.setItem(KEYS.DB_VERSION, '8');
  storage.setItem(KEYS.CATEGORIES, JSON.stringify([{ id: 1, name: 'Burgers', displayOrder: 1 }, { id: 2, name: 'Drinks', displayOrder: 2 }]));
  storage.setItem(KEYS.MENU_ITEMS, JSON.stringify([
    { id: 1, categoryId: 1, name: 'Zinger', price: 120, isVeg: false, isAvailable: true, sortOrder: 0, stockQuantity: 12, imageUrl: big },
    { id: 2, categoryId: 2, name: 'Campa', price: 20, isVeg: true, isAvailable: true, sortOrder: 1, stockQuantity: 40 }
  ]));
  storage.setItem(KEYS.STAFF, JSON.stringify([{ id: 1, name: 'Admin', pin: '1234', role: 'ADMIN', isActive: true }]));
  const t = new Date(2026, 10, 18, 13).getTime();
  storage.setItem(KEYS.BILLS, JSON.stringify([
    bill('MZB-20261118-0002', t + 60_000, 357.5, 3),
    bill('MZB-20261118-0001', t, 120),
    bill('MZB-20261118-0001', t, 120), // duplicate number in raw data
    { id: 77, billNumber: 'OLD-1', timestamp: t - 86_400_000, totalAmount: 99.99, items: [{ name: 'Legacy', qty: 2 }] } // flat legacy shape
  ]));
  storage.setItem(KEYS.CUSTOMER_KHATA, JSON.stringify([
    { id: 'ai-1763450000000', customerName: 'Rahman', amount: 850, type: 'DEBIT', note: 'Zinger x2', date: '2026-11-18', createdAt: 1763450000000 },
    { id: 5, customerName: 'Rahman', type: 'PAYMENT', amount: 300.1, description: 'cash', dateStr: '2026-11-19', timestamp: 2 }
  ]));
  storage.setItem(KEYS.STAFF_KHATA, JSON.stringify([{ id: 2, staffId: 7, staffName: 'Imran', type: 'ADVANCE', amount: 500, description: '', dateStr: '2026-11-03', timestamp: 2 }]));
  storage.setItem(KEYS.SALARY_PAYMENTS, JSON.stringify([{ id: 's1', staffId: 7, month: '2026-10', netPaid: 9000, paidDate: '2026-11-01' }]));
  storage.setItem(KEYS.ATTENDANCE, JSON.stringify({ '2026-11-03': { '7': 'PRESENT', '1': 'HALF_DAY' }, '2026-11-04': {} }));
  storage.setItem(KEYS.PURCHASE_CATALOG, JSON.stringify([{ id: 'p_onion', name: 'Onion', unitHint: 'per kg', defaultRate: 60 }]));
  storage.setItem(KEYS.PURCHASE_LEDGER, JSON.stringify({ '2026-11-18': { p_onion: { itemId: 'p_onion', qty: 5, rate: 60.5 } }, '2026-11-19': {} }));
  storage.setItem(KEYS.ITEM_RECIPES, JSON.stringify({ 1: { menuItemId: 1, ingredients: [{ id: 'a', rate: 10, qtyUsed: 1 }], packagingCost: 4, updatedAt: 1 } }));
  storage.setItem(KEYS.RECIPE_RAW_UNITS, JSON.stringify([{ id: 'ru_bun', name: 'Bun', unit: '1 pc', unitRate: 10 }]));
  storage.setItem(KEYS.OVERHEAD_BY_MONTH, JSON.stringify({ '2026-11': '15000', '2026-10': '' }));
  storage.setItem(KEYS.GST_RATE, '5');
  storage.setItem('mezban_bill_seq_20261118', '2');
  storage.setItem('mezbaan_menu_items', JSON.stringify([{ id: 9, name: 'Old Special' }])); // old copy → raw
  storage.setItem(KEYS.STAFF_KHATA + '_broken_test', '{not json'); // unknown business key, not JSON → raw
  storage.setItem(KEYS.DARK_MODE, 'true'); // device pref → never mirrored
  storage.setItem('unrelated_key', 'x'); // not ours → ignored
}

export function deps(driver: NodeSqliteDriver, extra: Partial<BootDeps> = {}) {
  const files: { name: string; content: string }[] = [];
  const d: BootDeps = {
    driver,
    source: { getItem: (k) => kv.getItem(k), keys: () => kv.keys() },
    subscribe: (l) => onStorageWrite((k) => l(k)),
    saveFile: async (name, content) => { files.push({ name, content }); return `Downloads/${name}`; },
    exportBackup: exportAppDataJSON,
    log: quiet,
    ...extra
  };
  return { d, files };
}

/** Verifies SQLite against what is in localStorage right now. */
export async function verifyNow(mirror: SqliteMirror) {
  await mirror.flush();
  const snaps = new Map(mirror.businessKeys().map((k) => [k, snapshotDoc(k, kv.getItem(k))]));
  return mirror.verify(snaps);
}

export function mirrorOf(s: MirrorStatus): SqliteMirror {
  assert.ok(s.state === 'imported' || s.state === 'verified', `expected running mirror, got ${s.state} ${'reason' in s ? s.reason : ''}`);
  return (s as any).mirror;
}

export async function count(driver: NodeSqliteDriver, table: string): Promise<number> {
  const [r] = await driver.query<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table}`);
  return Number(r.n);
}

