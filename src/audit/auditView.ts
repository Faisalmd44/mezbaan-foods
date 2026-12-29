/**
 * Audit log viewer helpers (Phase 6g). Read-only: the log itself stays
 * append-only (src/audit/audit.ts has no edit or delete).
 */
import type { AuditEntry } from './audit';

export type AuditGroup = 'ALL' | 'SALES' | 'SPENDING' | 'KHATA' | 'STAFF' | 'MENU_STOCK' | 'SETTINGS' | 'SIGN_IN';

export const GROUP_LABEL: Record<AuditGroup, string> = {
  ALL: 'All',
  SALES: 'Sales & refunds',
  SPENDING: 'Spending',
  KHATA: 'Khata',
  STAFF: 'Staff',
  MENU_STOCK: 'Menu & stock',
  SETTINGS: 'Settings & data',
  SIGN_IN: 'Sign-in',
};

const PREFIXES: [AuditGroup, string[]][] = [
  ['SALES', ['bill.', 'refund.', 'day.']],
  ['SPENDING', ['expense.', 'salary.', 'supplier.', 'purchase.', 'overhead']],
  ['KHATA', ['khata.']],
  ['STAFF', ['staff.', 'attendance.']],
  ['MENU_STOCK', ['menu.', 'stock.', 'recipe']],
  ['SETTINGS', ['settings.', 'data.']],
  ['SIGN_IN', ['auth.']],
];

export function actionGroup(action: string): Exclude<AuditGroup, 'ALL'> | null {
  for (const [group, prefixes] of PREFIXES) if (prefixes.some((p) => action.startsWith(p))) return group as Exclude<AuditGroup, 'ALL'>;
  return null;
}

const LABELS: Record<string, string> = {
  'bill.create': 'Bill made',
  'bill.delete': 'Bill deleted',
  'bill.afterClose': 'Sale after day closed',
  'refund.create': 'Refund',
  'day.close': 'Day closed',
  'day.reopen': 'Day reopened',
  'expense.add': 'Expense added',
  'expense.edit': 'Expense changed',
  'expense.delete': 'Expense deleted',
  'expense.carryOver': 'Monthly overhead carried over',
  'salary.paid': 'Salary paid',
  'salary.undo': 'Salary payment undone',
  'supplier.add': 'Supplier added',
  'supplier.edit': 'Supplier changed',
  'supplier.delete': 'Supplier deleted',
  'supplier.deactivate': 'Supplier made inactive',
  'supplier.payment': 'Supplier paid',
  'supplier.payment.edit': 'Supplier payment changed',
  'supplier.payment.delete': 'Supplier payment deleted',
  'purchase.edit': 'Purchases edited',
  'purchase.payment': 'Purchase paid-by changed',
  'purchase.catalog.edit': 'Purchase items edited',
  'khata.customer.udhaar': 'Customer udhaar',
  'khata.customer.payment': 'Customer payment (jama)',
  'khata.customer.delete': 'Customer khata entry deleted',
  'khata.customer.clear': 'Customer khata cleared',
  'khata.staff.food': 'Staff food',
  'khata.staff.advance': 'Staff cash advance',
  'khata.staff.delete': 'Staff khata entry deleted',
  'khata.staff.clearMonth': 'Staff khata month settled',
  'khata.conversion': 'Khata sales conversion',
  'khata.conversion.failed': 'Khata conversion failed',
  'staff.add': 'Staff added',
  'staff.edit': 'Staff changed',
  'staff.remove': 'Staff removed',
  'attendance.mark': 'Attendance marked',
  'menu.add': 'Menu item added',
  'menu.delete': 'Menu item deleted',
  'menu.availability': 'Menu item on/off',
  'menu.stock': 'Menu stock changed',
  'menu.reset': 'Official menu restored',
  'menu.aliases': 'Voice names changed',
  'stock.count': 'Stock count',
  'stock.waste': 'Wastage',
  'stock.adjust': 'Stock adjusted',
  'stock.setup': 'Stock setup',
  'stock.link': 'Ingredient linked to stock',
  'recipe.edit': 'Recipe edited',
  'recipe.units.edit': 'Unit rates edited',
  'settings.change': 'Setting changed',
  'settings.overhead': 'Overhead changed',
  'data.restore': 'Data restored',
  'data.restore.failed': 'Restore failed',
  'auth.login': 'Signed in',
  'auth.switch': 'Switched user',
  'auth.admin.setup': 'Admin PIN set up',
  'auth.pin.changed': 'PIN changed',
  'auth.login.failed': 'Wrong PIN',
  'auth.locked': 'Locked after wrong PINs',
  'auth.approval': 'Admin approved',
  'auth.denied': 'Approval refused',
  'auth.pin.reset': 'PIN changed / reset',
  'auth.pins.converted': 'PINs secured',
};

export function actionLabel(action: string): string {
  return LABELS[action] ?? action;
}

/** Warning-worthy actions (deletes, failures, sign-in problems). */
export function isAlert(action: string): boolean {
  return /delete|clear|failed|locked|denied|remove|reopen|afterClose|restore/.test(action);
}

/** Newest first, filtered by group and free text (action, label, who, target, details). */
export function filterAudit(entries: AuditEntry[], group: AuditGroup, query: string): AuditEntry[] {
  const q = query.trim().toLowerCase();
  return entries
    .filter((e) => e && typeof e.action === 'string')
    .filter((e) => group === 'ALL' || actionGroup(e.action) === group)
    .filter((e) => {
      if (!q) return true;
      const hay = [e.action, actionLabel(e.action), e.actorName, e.target ?? '', e.details ? JSON.stringify(e.details) : ''].join(' ').toLowerCase();
      return hay.includes(q);
    })
    .sort((a, b) => (Number(b.seq) || 0) - (Number(a.seq) || 0) || (Number(b.ts) || 0) - (Number(a.ts) || 0));
}

/**
 * Entries are numbered 1, 2, 3…; a missing number means entries were lost
 * (for example an old backup restored over newer data on another phone).
 */
export function missingSeqs(entries: AuditEntry[]): { count: number; first: number | null } {
  const seqs = entries.map((e) => Number(e?.seq)).filter((n) => Number.isInteger(n) && n > 0).sort((a, b) => a - b);
  let count = 0;
  let first: number | null = null;
  let expected = 1;
  for (const s of seqs) {
    if (s > expected) {
      if (first === null) first = expected;
      count += s - expected;
    }
    if (s >= expected) expected = s + 1;
  }
  return { count, first };
}

/** Details as short "key: value" lines for display. */
export function detailLines(details: Record<string, unknown> | undefined): string[] {
  if (!details || typeof details !== 'object') return [];
  return Object.entries(details).map(([k, v]) => {
    let val: string;
    if (v && typeof v === 'object' && 'from' in (v as object) && 'to' in (v as object)) {
      const o = v as { from: unknown; to: unknown };
      val = `${fmt(o.from)} → ${fmt(o.to)}`;
    } else val = fmt(v);
    return `${k}: ${val}`;
  });
}

function fmt(v: unknown): string {
  if (v === null || v === undefined) return '—';
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}
