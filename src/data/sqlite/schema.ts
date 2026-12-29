// SQLite schema v1 and how each localStorage key maps to a table.
//
// Every table row keeps `raw_json`, the complete original record, so the
// localStorage value can be rebuilt exactly (nothing lost). Typed columns
// (money in integer paise, dates, ids) are copies for querying later.
// Every row has business_id ('mezbaan' for now) for multi-business later.
import { KEYS } from '../keys';
import { toPaise } from '../../finance/money';
import { toDateKey } from '../../finance/profit';
import type { SqlBatch, SqlValue } from './driver';

// v2 (Phase 2d): docs.ls_copy = 'current' | 'stale' (is the localStorage copy up to date?)
// v3 (Phase 3): audit_log table (new table only; nothing existing changes)
// v4 (Phase 4b): refunds table (new table only)
// v5 (Phase 4c): expenses table (new table only)
// v6 (Phase 4d): suppliers + supplier_payments tables; purchase_entries and
//     purchase_catalog get paid_by / supplier_id columns (added, nullable)
// v7 (Phase 4e): day_closings table (new table only)
// v8 (Phase 5): stock_moves table; purchase_catalog gets base_unit / pack_size / reorder_level
//     and recipe_raw_units gets stock_item_id / stock_qty (added, nullable)
export const SCHEMA_VERSION = 8;
export const DEFAULT_BUSINESS_ID = 'mezbaan';

type ColType = 'TEXT' | 'INTEGER' | 'REAL';

export interface ColumnDef {
  name: string;
  type: ColType;
  get: (rec: any, k1?: string, k2?: string) => unknown;
}

export interface DocSpec {
  key: string;
  table: string;
  /** array = list of records; object = { key: value }; object2 = { key1: { key2: value } } */
  shape: 'array' | 'object' | 'object2';
  /** Row position counted from the start (append lists) or the end (newest-first lists). */
  order?: 'fromStart' | 'fromEnd';
  /** Array record identity; default String(rec.id). */
  identity?: (rec: any) => unknown;
  /** Column names holding the object keys (object / object2). */
  k1Col?: string;
  k2Col?: string;
  columns: ColumnDef[];
}

// ---------- value helpers (never throw; bad values become NULL) ----------

const text = (v: unknown): SqlValue => (v === undefined || v === null ? null : String(v));
const int = (v: unknown): SqlValue => {
  const n = Number(v);
  return v === null || v === undefined || v === '' || !isFinite(n) ? null : Math.trunc(n);
};
const real = (v: unknown): SqlValue => {
  const n = Number(v);
  return v === null || v === undefined || v === '' || !isFinite(n) ? null : n;
};
const bool = (v: unknown): SqlValue => (v === true ? 1 : v === false ? 0 : null);
const paise = (v: unknown): SqlValue => (v === null || v === undefined || v === '' ? null : toPaise(v));
const tsDateKey = (v: unknown): SqlValue => {
  const n = Number(v);
  return isFinite(n) && n > 0 ? toDateKey(n) : null;
};

export function coerce(type: ColType, v: unknown): SqlValue {
  if (v === null || v === undefined) return null;
  if (type === 'TEXT') return text(v);
  if (type === 'INTEGER') return typeof v === 'boolean' ? bool(v) : int(v);
  return real(v);
}

const billOf = (rec: any) => (rec && rec.bill ? rec.bill : rec);

// ---------- key → table mapping ----------

export const DOC_SPECS: DocSpec[] = [
  {
    key: KEYS.CATEGORIES, table: 'categories', shape: 'array', order: 'fromStart',
    columns: [
      { name: 'name', type: 'TEXT', get: (r) => text(r.name) },
      { name: 'display_order', type: 'INTEGER', get: (r) => int(r.displayOrder) }
    ]
  },
  {
    key: KEYS.MENU_ITEMS, table: 'menu_items', shape: 'array', order: 'fromStart',
    columns: [
      { name: 'category_id', type: 'INTEGER', get: (r) => int(r.categoryId) },
      { name: 'name', type: 'TEXT', get: (r) => text(r.name) },
      { name: 'price_paise', type: 'INTEGER', get: (r) => paise(r.price) },
      { name: 'is_veg', type: 'INTEGER', get: (r) => bool(r.isVeg) },
      { name: 'is_available', type: 'INTEGER', get: (r) => bool(r.isAvailable) },
      { name: 'stock_qty', type: 'REAL', get: (r) => real(r.stockQuantity) }
    ]
  },
  {
    key: KEYS.STAFF, table: 'staff', shape: 'array', order: 'fromStart',
    columns: [
      { name: 'name', type: 'TEXT', get: (r) => text(r.name) },
      { name: 'role', type: 'TEXT', get: (r) => text(r.role) },
      { name: 'is_active', type: 'INTEGER', get: (r) => bool(r.isActive) },
      { name: 'monthly_salary_paise', type: 'INTEGER', get: (r) => paise(r.monthlySalary) },
      { name: 'joining_date', type: 'TEXT', get: (r) => text(r.joiningDate) }
    ]
  },
  {
    key: KEYS.BILLS, table: 'bills', shape: 'array', order: 'fromEnd',
    identity: (r) => billOf(r)?.billNumber ?? billOf(r)?.id,
    columns: [
      { name: 'bill_number', type: 'TEXT', get: (r) => text(billOf(r).billNumber) },
      { name: 'ts', type: 'INTEGER', get: (r) => int(billOf(r).timestamp) },
      { name: 'date_key', type: 'TEXT', get: (r) => tsDateKey(billOf(r).timestamp) },
      { name: 'subtotal_paise', type: 'INTEGER', get: (r) => paise(billOf(r).subtotal) },
      { name: 'discount_paise', type: 'INTEGER', get: (r) => paise(billOf(r).discountAmount) },
      { name: 'tax_paise', type: 'INTEGER', get: (r) => paise(billOf(r).taxAmount) },
      { name: 'total_paise', type: 'INTEGER', get: (r) => paise(billOf(r).totalAmount) },
      { name: 'payment_mode', type: 'TEXT', get: (r) => text(billOf(r).paymentMode) },
      { name: 'customer_name', type: 'TEXT', get: (r) => text(billOf(r).customerName) },
      { name: 'staff_name', type: 'TEXT', get: (r) => text(billOf(r).staffName) }
    ]
  },
  {
    key: KEYS.CUSTOMER_KHATA, table: 'customer_khata', shape: 'array', order: 'fromEnd',
    columns: [
      { name: 'customer_name', type: 'TEXT', get: (r) => text(r.customerName) },
      { name: 'phone', type: 'TEXT', get: (r) => text(r.phone) },
      { name: 'type', type: 'TEXT', get: (r) => text(r.type) },
      { name: 'amount_paise', type: 'INTEGER', get: (r) => paise(r.amount) },
      { name: 'date_key', type: 'TEXT', get: (r) => text(r.dateStr ?? r.date) },
      { name: 'ts', type: 'INTEGER', get: (r) => int(r.timestamp ?? r.createdAt) }
    ]
  },
  {
    key: KEYS.STAFF_KHATA, table: 'staff_khata', shape: 'array', order: 'fromEnd',
    columns: [
      { name: 'staff_id', type: 'TEXT', get: (r) => text(r.staffId) },
      { name: 'staff_name', type: 'TEXT', get: (r) => text(r.staffName) },
      { name: 'type', type: 'TEXT', get: (r) => text(r.type) },
      { name: 'amount_paise', type: 'INTEGER', get: (r) => paise(r.amount) },
      { name: 'date_key', type: 'TEXT', get: (r) => text(r.dateStr) },
      { name: 'ts', type: 'INTEGER', get: (r) => int(r.timestamp) }
    ]
  },
  {
    key: KEYS.SALARY_PAYMENTS, table: 'salary_payments', shape: 'array', order: 'fromEnd',
    columns: [
      { name: 'staff_id', type: 'TEXT', get: (r) => text(r.staffId) },
      { name: 'month', type: 'TEXT', get: (r) => text(r.month) },
      { name: 'net_paid_paise', type: 'INTEGER', get: (r) => paise(r.netPaid) },
      { name: 'paid_date', type: 'TEXT', get: (r) => text(r.paidDate) }
    ]
  },
  {
    key: KEYS.ATTENDANCE, table: 'attendance', shape: 'object2', k1Col: 'date_key', k2Col: 'staff_id',
    columns: [{ name: 'status', type: 'TEXT', get: (v) => text(v) }]
  },
  {
    key: KEYS.PURCHASE_CATALOG, table: 'purchase_catalog', shape: 'array', order: 'fromStart',
    columns: [
      { name: 'name', type: 'TEXT', get: (r) => text(r.name) },
      { name: 'unit_hint', type: 'TEXT', get: (r) => text(r.unitHint) },
      { name: 'default_rate_paise', type: 'INTEGER', get: (r) => paise(r.defaultRate) },
      { name: 'supplier_id', type: 'TEXT', get: (r) => text(r.supplierId) },
      { name: 'base_unit', type: 'TEXT', get: (r) => text(r.baseUnit) },
      { name: 'pack_size', type: 'REAL', get: (r) => real(r.packSize) },
      { name: 'reorder_level', type: 'REAL', get: (r) => real(r.reorderLevel) }
    ]
  },
  {
    key: KEYS.PURCHASE_LEDGER, table: 'purchase_entries', shape: 'object2', k1Col: 'date_key', k2Col: 'item_id',
    columns: [
      { name: 'qty', type: 'REAL', get: (v) => real(v?.qty) },
      { name: 'rate_paise', type: 'INTEGER', get: (v) => paise(v?.rate) },
      { name: 'paid_by', type: 'TEXT', get: (v) => text(v?.paidBy ?? 'CASH') },
      { name: 'supplier_id', type: 'TEXT', get: (v) => text(v?.supplierId) }
    ]
  },
  {
    key: KEYS.ITEM_RECIPES, table: 'recipes', shape: 'object', k1Col: 'menu_item_id',
    columns: [{ name: 'packaging_paise', type: 'INTEGER', get: (v) => paise(v?.packagingCost) }]
  },
  {
    key: KEYS.RECIPE_RAW_UNITS, table: 'recipe_raw_units', shape: 'array', order: 'fromStart',
    columns: [
      { name: 'name', type: 'TEXT', get: (r) => text(r.name) },
      { name: 'unit', type: 'TEXT', get: (r) => text(r.unit) },
      { name: 'unit_rate_paise', type: 'INTEGER', get: (r) => paise(r.unitRate) },
      { name: 'stock_item_id', type: 'TEXT', get: (r) => text(r.stockItemId) },
      { name: 'stock_qty', type: 'REAL', get: (r) => real(r.stockQty) }
    ]
  },
  {
    key: KEYS.OVERHEAD_BY_MONTH, table: 'overhead_months', shape: 'object', k1Col: 'month',
    columns: [{ name: 'amount_paise', type: 'INTEGER', get: (v) => paise(v) }]
  },
  {
    key: KEYS.REFUNDS, table: 'refunds', shape: 'array', order: 'fromEnd',
    identity: (r) => r.refundNumber,
    columns: [
      { name: 'bill_number', type: 'TEXT', get: (r) => text(r.billNumber) },
      { name: 'ts', type: 'INTEGER', get: (r) => int(r.timestamp) },
      { name: 'date_key', type: 'TEXT', get: (r) => text(r.dateKey) },
      { name: 'amount_paise', type: 'INTEGER', get: (r) => paise(r.amount) },
      { name: 'method', type: 'TEXT', get: (r) => text(r.method) },
      { name: 'by_name', type: 'TEXT', get: (r) => text(r.byName) }
    ]
  },
  {
    key: KEYS.EXPENSES, table: 'expenses', shape: 'array', order: 'fromEnd',
    columns: [
      { name: 'kind', type: 'TEXT', get: (r) => text(r.kind) },
      { name: 'date_key', type: 'TEXT', get: (r) => text(r.dateKey) },
      { name: 'month', type: 'TEXT', get: (r) => text(r.month) },
      { name: 'amount_paise', type: 'INTEGER', get: (r) => paise(r.amount) },
      { name: 'category', type: 'TEXT', get: (r) => text(r.category) },
      { name: 'method', type: 'TEXT', get: (r) => text(r.method) }
    ]
  },
  {
    key: KEYS.SUPPLIERS, table: 'suppliers', shape: 'array', order: 'fromStart',
    columns: [
      { name: 'name', type: 'TEXT', get: (r) => text(r.name) },
      { name: 'phone', type: 'TEXT', get: (r) => text(r.phone) },
      { name: 'opening_paise', type: 'INTEGER', get: (r) => paise(r.openingBalance) },
      { name: 'is_active', type: 'INTEGER', get: (r) => bool(r.isActive) }
    ]
  },
  {
    key: KEYS.SUPPLIER_PAYMENTS, table: 'supplier_payments', shape: 'array', order: 'fromEnd',
    columns: [
      { name: 'supplier_id', type: 'TEXT', get: (r) => text(r.supplierId) },
      { name: 'date_key', type: 'TEXT', get: (r) => text(r.dateKey) },
      { name: 'amount_paise', type: 'INTEGER', get: (r) => paise(r.amount) },
      { name: 'method', type: 'TEXT', get: (r) => text(r.method) }
    ]
  },
  {
    key: KEYS.DAY_CLOSINGS, table: 'day_closings', shape: 'array', order: 'fromEnd',
    columns: [
      { name: 'date_key', type: 'TEXT', get: (r) => text(r.dateKey) },
      { name: 'status', type: 'TEXT', get: (r) => text(r.status) },
      { name: 'expected_paise', type: 'INTEGER', get: (r) => paise(r.expectedCash) },
      { name: 'counted_paise', type: 'INTEGER', get: (r) => paise(r.countedCash) },
      { name: 'difference_paise', type: 'INTEGER', get: (r) => paise(r.difference) },
      { name: 'closed_by', type: 'TEXT', get: (r) => text(r.closedBy) }
    ]
  },
  {
    key: KEYS.STOCK_MOVES, table: 'stock_moves', shape: 'array', order: 'fromStart',
    columns: [
      { name: 'item_id', type: 'TEXT', get: (r) => text(r.itemId) },
      { name: 'type', type: 'TEXT', get: (r) => text(r.type) },
      { name: 'qty', type: 'REAL', get: (r) => real(r.qty) },
      { name: 'date_key', type: 'TEXT', get: (r) => text(r.dateKey) },
      { name: 'ts', type: 'INTEGER', get: (r) => int(r.ts) },
      { name: 'by_name', type: 'TEXT', get: (r) => text(r.byName) }
    ]
  },
  {
    key: KEYS.AUDIT_LOG, table: 'audit_log', shape: 'array', order: 'fromStart',
    identity: (r) => r.seq,
    columns: [
      { name: 'ts', type: 'INTEGER', get: (r) => int(r.ts) },
      { name: 'actor_id', type: 'INTEGER', get: (r) => int(r.actorId) },
      { name: 'actor_name', type: 'TEXT', get: (r) => text(r.actorName) },
      { name: 'action', type: 'TEXT', get: (r) => text(r.action) },
      { name: 'target', type: 'TEXT', get: (r) => text(r.target) },
      { name: 'amount_paise', type: 'INTEGER', get: (r) => paise(r.amount) }
    ]
  }
];

export const SPEC_BY_KEY = new Map(DOC_SPECS.map((s) => [s.key, s]));

/** Child table for bill lines (derived from bills.raw_json; kept for querying). */
export const BILL_ITEMS_TABLE = 'bill_items';
export const BILL_ITEM_COLUMNS: ColumnDef[] = [
  { name: 'line_no', type: 'INTEGER', get: (_l, idx) => int(idx) },
  { name: 'item_id', type: 'INTEGER', get: (l) => int(l.itemId) },
  { name: 'item_name', type: 'TEXT', get: (l) => text(l.itemName ?? l.name) },
  { name: 'qty', type: 'REAL', get: (l) => real(l.quantity ?? l.qty) },
  { name: 'unit_price_paise', type: 'INTEGER', get: (l) => paise(l.unitPrice) },
  { name: 'line_total_paise', type: 'INTEGER', get: (l) => paise(l.lineTotal) }
];

// ---------- DDL ----------

function tableDdl(spec: DocSpec): string[] {
  const keyCols = [spec.k1Col, spec.k2Col].filter(Boolean).map((c) => `${c} TEXT`);
  const typed = spec.columns.map((c) => `${c.name} ${c.type}`);
  const cols = [
    `business_id TEXT NOT NULL DEFAULT '${DEFAULT_BUSINESS_ID}'`,
    'row_key TEXT NOT NULL',
    'position INTEGER NOT NULL',
    'raw_json TEXT',
    ...keyCols,
    ...typed,
    'PRIMARY KEY (business_id, row_key)'
  ];
  return [`CREATE TABLE IF NOT EXISTS ${spec.table} (${cols.join(', ')})`];
}

export function schemaBatches(): SqlBatch[] {
  const ddl: string[] = [
    'CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT)',
    `CREATE TABLE IF NOT EXISTS docs (business_id TEXT NOT NULL DEFAULT '${DEFAULT_BUSINESS_ID}', key TEXT NOT NULL, mode TEXT NOT NULL, raw_value TEXT, hash TEXT NOT NULL, updated_at INTEGER, ls_copy TEXT NOT NULL DEFAULT 'current', PRIMARY KEY (business_id, key))`,
    'CREATE TABLE IF NOT EXISTS import_log (id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, kind TEXT NOT NULL, ok INTEGER NOT NULL, report_json TEXT)',
    ...DOC_SPECS.flatMap(tableDdl),
    `CREATE TABLE IF NOT EXISTS ${BILL_ITEMS_TABLE} (business_id TEXT NOT NULL DEFAULT '${DEFAULT_BUSINESS_ID}', bill_row_key TEXT NOT NULL, ${BILL_ITEM_COLUMNS.map((c) => `${c.name} ${c.type}`).join(', ')}, PRIMARY KEY (business_id, bill_row_key, line_no))`,
    'CREATE INDEX IF NOT EXISTS idx_bills_date ON bills (business_id, date_key)',
    'CREATE INDEX IF NOT EXISTS idx_bill_items_item ON bill_items (business_id, item_id)',
    'CREATE INDEX IF NOT EXISTS idx_customer_khata_name ON customer_khata (business_id, customer_name)',
    'CREATE INDEX IF NOT EXISTS idx_staff_khata_staff ON staff_khata (business_id, staff_id, date_key)',
    'CREATE INDEX IF NOT EXISTS idx_purchase_entries_item ON purchase_entries (business_id, item_id)',
    'CREATE INDEX IF NOT EXISTS idx_audit_log_ts ON audit_log (business_id, ts)',
    'CREATE INDEX IF NOT EXISTS idx_refunds_bill ON refunds (business_id, bill_number)',
    'CREATE INDEX IF NOT EXISTS idx_expenses_date ON expenses (business_id, date_key)'
  ];
  return [
    ...ddl.map((sql) => ({ sql })),
    { sql: "INSERT OR IGNORE INTO meta (key, value) VALUES ('schema_version', ?)", rows: [[String(SCHEMA_VERSION)]] }
  ];
}
