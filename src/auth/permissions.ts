// Role-based permissions (Phase 3, approved matrix).
import type { AppScreen, Staff, StaffRole } from '../types';

export type Permission =
  | 'billing'            // POS checkout, AI bill drafts
  | 'sales.view'         // Sales list
  | 'reports.profit'     // Net profit, partner share, AI profit answers
  | 'khata.customer'     // Customer khata entries (add)
  | 'khata.delete'       // Delete / clear any khata entries
  | 'purchase'           // Daily purchase ledger, recipe unit rates
  | 'menu.manage'        // Menu screen
  | 'staff.view.all'     // See every staff member (Staff screen)
  | 'staff.manage'       // Add / edit / remove staff, set PINs
  | 'staff.khata.add'    // Add staff food / advance entries in the Staff screen
  | 'salary.manage'      // Mark salary paid / undo
  | 'attendance.all'     // Mark anyone's attendance
  | 'attendance.own'     // Mark own attendance
  | 'settings'           // Settings screen and every setting change
  | 'data.restore'       // Restore from file / Google Sheet
  | 'refund'             // Refund a bill (Phase 4b)
  | 'expenses.add'       // Add an expense (Phase 4c)
  | 'expenses.manage'    // Edit / delete expenses, see the full expense book
  | 'suppliers.add'      // Add suppliers and supplier payments (Phase 4d)
  | 'suppliers.manage'   // Edit / delete suppliers and supplier payments
  | 'day.close'          // Close a day (cash count) (Phase 4e)
  | 'day.reopen'         // Reopen a closed day
  | 'closed.day.edit'    // Change anything dated on a closed day / sell after closing
  | 'stock.waste'        // Record wastage (Phase 5)
  | 'stock.manage';      // Stock counts, adjustments, units / reorder levels, ingredient links

const ALL: Permission[] = [
  'billing', 'sales.view', 'reports.profit', 'khata.customer', 'khata.delete', 'purchase', 'menu.manage',
  'staff.view.all', 'staff.manage', 'staff.khata.add', 'salary.manage', 'attendance.all', 'attendance.own',
  'settings', 'data.restore', 'refund', 'expenses.add', 'expenses.manage', 'suppliers.add', 'suppliers.manage',
  'day.close', 'day.reopen', 'closed.day.edit', 'stock.waste', 'stock.manage'
];

export const ROLE_PERMISSIONS: Record<StaffRole, readonly Permission[]> = {
  ADMIN: ALL,
  // Billing, sales list, khata entries, purchases (+ own attendance).
  CASHIER: ['billing', 'sales.view', 'khata.customer', 'purchase', 'attendance.own', 'expenses.add', 'suppliers.add', 'day.close', 'stock.waste'],
  // Own attendance and own khata only.
  FOOD_MAKER: ['attendance.own'],
  KITCHEN_HELPER: ['attendance.own'],
  WORKER: ['attendance.own']
};

export const PERMISSION_LABELS: Record<Permission, string> = {
  billing: 'billing',
  'sales.view': 'viewing sales',
  'reports.profit': 'viewing profit',
  'khata.customer': 'customer khata',
  'khata.delete': 'deleting khata entries',
  purchase: 'purchases',
  'menu.manage': 'managing the menu',
  'staff.view.all': 'viewing all staff',
  'staff.manage': 'managing staff',
  'staff.khata.add': 'adding staff khata entries',
  'salary.manage': 'salary payments',
  'attendance.all': 'marking attendance',
  'attendance.own': 'marking own attendance',
  settings: 'changing settings',
  'data.restore': 'restoring data',
  refund: 'a refund',
  'expenses.add': 'adding an expense',
  'expenses.manage': 'changing expenses',
  'suppliers.add': 'adding a supplier or payment',
  'suppliers.manage': 'changing suppliers or payments',
  'day.close': 'closing the day',
  'day.reopen': 'reopening a closed day',
  'closed.day.edit': 'a change on a closed day',
  'stock.waste': 'recording wastage',
  'stock.manage': 'stock counts and stock setup'
};

/** Actions that always ask for a PIN (approved list), on top of the permission check. */
export const PIN_REQUIRED: ReadonlySet<Permission> = new Set<Permission>([
  'khata.delete', 'staff.manage', 'salary.manage', 'settings', 'data.restore', 'refund', 'expenses.manage', 'suppliers.manage', 'day.reopen', 'closed.day.edit', 'stock.manage'
]);

export function can(staff: Pick<Staff, 'role' | 'isActive'> | null | undefined, perm: Permission): boolean {
  if (!staff || staff.isActive === false) return false;
  return (ROLE_PERMISSIONS[staff.role] ?? []).includes(perm);
}

const SCREEN_PERMISSION: Record<AppScreen, Permission | 'any'> = {
  HOME: 'sales.view', // Phase 6b dashboard: today's sales; profit and stock parts check their own permission
  POS: 'billing',
  SALES: 'sales.view',
  MENU: 'menu.manage',
  STAFF: 'any', // everyone sees at least their own record
  SETTINGS: 'settings'
};

export function canOpenScreen(staff: Pick<Staff, 'role' | 'isActive'> | null | undefined, screen: AppScreen): boolean {
  const p = SCREEN_PERMISSION[screen];
  return p === 'any' ? Boolean(staff && staff.isActive !== false) : can(staff, p);
}

export function firstAllowedScreen(staff: Pick<Staff, 'role' | 'isActive'> | null | undefined): AppScreen {
  // Phase 6b: the Home dashboard is the first screen after sign-in.
  const order: AppScreen[] = ['HOME', 'POS', 'SALES', 'STAFF', 'MENU', 'SETTINGS'];
  return order.find((s) => canOpenScreen(staff, s)) ?? 'STAFF';
}
