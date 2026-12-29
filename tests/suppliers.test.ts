// Phase 4d: suppliers and payables.
import { storage, resetEnv } from './support/browserEnv';
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { setStorageAdapter, browserStorageAdapter } from '../src/data/persistence';
import { KEYS } from '../src/data/keys';
import {
  addSupplier, updateSupplier, removeSupplier, loadSuppliers, addSupplierPayment, updateSupplierPayment, deleteSupplierPayment,
  setPurchasePayment, creditPurchases, supplierBalances, cashPurchasesOn, cashSupplierPaymentsOn
} from '../src/suppliers/suppliers';
import { loadPurchaseCatalog, loadPurchaseLedger, savePurchaseLedger } from '../src/utils/dailyPurchase';
import { computeProfit, makePeriod } from '../src/finance/profit';
import { loadAuditLog } from '../src/audit/audit';
import { can, PIN_REQUIRED } from '../src/auth/permissions';
import { exportAppDataJSON, restoreAppDataJSON } from '../src/data/storage';
import { mapDoc, rebuildDoc } from '../src/data/sqlite/mapping';
import { SPEC_BY_KEY } from '../src/data/sqlite/schema';
import { NodeSqliteDriver } from './support/nodeSqliteDriver';
import { SqliteMirror } from '../src/data/sqlite/mirror';

beforeEach(() => {
  resetEnv();
  setStorageAdapter(browserStorageAdapter);
});

function seedLedger() {
  loadPurchaseCatalog(); // default catalog (p_chicken_boneless, p_onion, …)
  savePurchaseLedger({
    '2026-11-17': {
      p_chicken_boneless: { itemId: 'p_chicken_boneless', qty: 5, rate: 280 },
      p_onion: { itemId: 'p_onion', qty: 3, rate: 60 }
    },
    '2026-11-18': { p_chicken_boneless: { itemId: 'p_chicken_boneless', qty: 4, rate: 290 } }
  });
}

const sup = (name: string, openingBalance = 0) => {
  const r = addSupplier({ name, phone: '98', openingBalance });
  assert.equal(r.ok, true);
  return (r as any).value.id as string;
};

test('suppliers: name required and unique; opening balance ≥ 0', () => {
  assert.deepEqual(addSupplier({ name: '  ' }), { ok: false, error: 'Write the supplier name' });
  sup('Salim Chicken');
  assert.deepEqual(addSupplier({ name: 'salim chicken' }), { ok: false, error: 'A supplier with this name already exists' });
  assert.deepEqual(addSupplier({ name: 'X', openingBalance: -5 }), { ok: false, error: 'Opening balance must be ₹0 or more' });
});

test('credit purchases add to the supplier; the item remembers its usual supplier; cash rows stay cash', () => {
  seedLedger();
  const salim = sup('Salim Chicken', 1000);
  setPurchasePayment('2026-11-17', 'p_chicken_boneless', 'CREDIT', salim);
  setPurchasePayment('2026-11-18', 'p_chicken_boneless', 'CREDIT'); // no supplier given → usual supplier
  assert.equal(loadPurchaseCatalog().find((c) => c.id === 'p_chicken_boneless')!.supplierId, salim);
  assert.deepEqual(creditPurchases().map((c) => [c.dateKey, c.amount, c.supplierId]), [['2026-11-18', 1160, salim], ['2026-11-17', 1400, salim]]);

  const b = supplierBalances().rows[0];
  assert.deepEqual([b.opening, b.credit, b.paid, b.balance], [1000, 2560, 0, 3560]);
  assert.equal(cashPurchasesOn('2026-11-17'), 180, 'only the onion row was paid in cash');
  assert.equal(cashPurchasesOn('2026-11-18'), 0);
});

test('editing quantity keeps how the row was paid', () => {
  seedLedger();
  const salim = sup('Salim Chicken');
  setPurchasePayment('2026-11-17', 'p_chicken_boneless', 'CREDIT', salim);
  // What the Purchase screen does when the quantity changes:
  const ledger = loadPurchaseLedger();
  const day = { ...ledger['2026-11-17'] };
  day.p_chicken_boneless = { ...day.p_chicken_boneless, itemId: 'p_chicken_boneless', qty: 6, rate: 280 };
  savePurchaseLedger({ ...ledger, '2026-11-17': day });
  const e = loadPurchaseLedger()['2026-11-17'].p_chicken_boneless;
  assert.deepEqual([e.qty, e.paidBy, e.supplierId], [6, 'CREDIT', salim]);
  assert.equal(supplierBalances().rows[0].credit, 1680);
});

test('payments reduce the balance; cash payments are cash out; edits and deletes are recorded', () => {
  seedLedger();
  const salim = sup('Salim Chicken');
  setPurchasePayment('2026-11-17', 'p_chicken_boneless', 'CREDIT', salim);
  const p1 = addSupplierPayment({ supplierId: salim, dateKey: '2026-11-18', amount: 1000, method: 'CASH' });
  const p2 = addSupplierPayment({ supplierId: salim, dateKey: '2026-11-18', amount: 200, method: 'UPI' });
  assert.equal(p1.ok && p2.ok, true);
  assert.equal(supplierBalances().rows[0].balance, 200);
  assert.equal(cashSupplierPaymentsOn('2026-11-18'), 1000);

  assert.equal(updateSupplierPayment((p2 as any).value.id, { supplierId: salim, dateKey: '2026-11-18', amount: 400, method: 'UPI' }).ok, true);
  assert.equal(supplierBalances().rows[0].balance, 0);
  assert.equal(deleteSupplierPayment((p1 as any).value.id), true);
  assert.equal(supplierBalances().rows[0].balance, 1000);
  const acts = loadAuditLog().map((e) => e.action);
  for (const a of ['supplier.add', 'purchase.payment', 'supplier.payment', 'supplier.payment.edit', 'supplier.payment.delete']) assert.ok(acts.includes(a), a);
});

test('payment validation gives clear reasons', () => {
  const salim = sup('Salim');
  assert.deepEqual(addSupplierPayment({ supplierId: 'nope', dateKey: '2026-11-18', amount: 5, method: 'CASH' }), { ok: false, error: 'Choose a supplier' });
  assert.deepEqual(addSupplierPayment({ supplierId: salim, dateKey: '2026-11-18', amount: 0, method: 'CASH' }), { ok: false, error: 'Amount must be more than ₹0' });
  assert.deepEqual(addSupplierPayment({ supplierId: salim, dateKey: '2999-01-01', amount: 5, method: 'CASH' }), { ok: false, error: 'The date cannot be in the future' });
});

test('credit rows without a supplier are flagged, not lost', () => {
  seedLedger();
  setPurchasePayment('2026-11-17', 'p_onion', 'CREDIT');
  assert.equal(supplierBalances().unassignedCredit, 180);
});

test('a supplier with history is kept as inactive; one without history is deleted', () => {
  seedLedger();
  const used = sup('Used');
  const unused = sup('Unused');
  setPurchasePayment('2026-11-17', 'p_onion', 'CREDIT', used);
  assert.deepEqual(removeSupplier(used), { removed: 'deactivated' });
  assert.deepEqual(removeSupplier(unused), { removed: 'deleted' });
  assert.deepEqual(loadSuppliers().map((s) => [s.name, s.isActive]), [['Used', false]]);
  assert.equal(supplierBalances().rows[0].balance, 180, 'balance still shown');
  assert.equal(updateSupplier(used, { name: 'Used Traders', openingBalance: 0 }).ok, true);
});

test('profit is unchanged by suppliers and credit (food cost still from recipes)', () => {
  seedLedger();
  const period = makePeriod({ filter: 'all' });
  const before = computeProfit({ bills: [], period, recipes: {}, menuSources: [], staffKhata: [], salaryPayments: [], overheadByMonth: {}, purchaseLedger: loadPurchaseLedger() });
  const salim = sup('Salim', 5000);
  setPurchasePayment('2026-11-17', 'p_chicken_boneless', 'CREDIT', salim);
  addSupplierPayment({ supplierId: salim, dateKey: '2026-11-18', amount: 1000, method: 'CASH' });
  const after = computeProfit({ bills: [], period, recipes: {}, menuSources: [], staffKhata: [], salaryPayments: [], overheadByMonth: {}, purchaseLedger: loadPurchaseLedger() });
  assert.deepEqual([after.netProfit, after.totalExpenses, after.purchaseLedgerTotal], [before.netProfit, before.totalExpenses, before.purchaseLedgerTotal]);
});

test('permissions: cashier adds, Admin (PIN) edits or deletes', () => {
  assert.equal(can({ role: 'CASHIER', isActive: true }, 'suppliers.add'), true);
  assert.equal(can({ role: 'CASHIER', isActive: true }, 'suppliers.manage'), false);
  assert.equal(PIN_REQUIRED.has('suppliers.manage'), true);
});

test('backups, restore and SQLite include suppliers, payments and how purchases were paid', async () => {
  seedLedger();
  const salim = sup('Salim', 100);
  setPurchasePayment('2026-11-17', 'p_chicken_boneless', 'CREDIT', salim);
  addSupplierPayment({ supplierId: salim, dateKey: '2026-11-18', amount: 50, method: 'UPI' });
  const backup = exportAppDataJSON();
  storage.removeItem(KEYS.SUPPLIERS);
  storage.removeItem(KEYS.SUPPLIER_PAYMENTS);
  assert.equal(restoreAppDataJSON(backup).ok, true);
  assert.equal(supplierBalances().rows[0].balance, 1450);
  for (const key of [KEYS.SUPPLIERS, KEYS.SUPPLIER_PAYMENTS]) {
    const spec = SPEC_BY_KEY.get(key)!;
    const v = JSON.parse(storage.getItem(key)!);
    assert.equal(JSON.stringify(rebuildDoc(spec, mapDoc(spec, v)!.map((x) => ({ raw_json: x.raw })))), JSON.stringify(v));
  }
  // An existing (older) SQLite database gets the new purchase columns added.
  const driver = new NodeSqliteDriver();
  await driver.open();
  await driver.execute([{ sql: "CREATE TABLE purchase_entries (business_id TEXT NOT NULL DEFAULT 'mezbaan', row_key TEXT NOT NULL, position INTEGER NOT NULL, raw_json TEXT, date_key TEXT, item_id TEXT, qty REAL, rate_paise INTEGER, PRIMARY KEY (business_id, row_key))" }]);
  const m = new SqliteMirror(driver, { getItem: () => null, keys: () => [] }, undefined, { info() {}, warn() {}, error() {} });
  await m.migrate();
  const cols = (await driver.query<{ name: string }>('PRAGMA table_info(purchase_entries)')).map((c) => c.name);
  assert.ok(cols.includes('paid_by') && cols.includes('supplier_id'));
});
