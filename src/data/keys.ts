// Every storage key the app uses, in one place.
// Key names are unchanged from earlier versions: existing data keeps working.
// Note the two spellings: older keys use "mezban_", newer ones "mezbaan_".

export const KEYS = {
  // Menu & settings (data/storage.ts)
  CATEGORIES: 'mezban_categories',
  MENU_ITEMS: 'mezban_menu_items',
  STAFF: 'mezban_staff',
  CURRENT_STAFF_ID: 'mezban_current_staff_id',
  BILLS: 'mezban_bills',
  DAILY_COUNTER_PREFIX: 'mezban_bill_seq_', // + YYYYMMDD
  LOW_STOCK_THRESHOLD: 'mezban_low_stock_threshold',
  GST_ENABLED: 'mezban_gst_enabled',
  GST_ENABLED_LEGACY: 'mezban_apply_gst',
  GST_RATE: 'mezban_gst_rate',
  GST_RATE_LEGACY: ['mezban_gst_percentage', 'gst_percentage', 'gst_rate'] as const,
  GSTIN: 'mezban_restaurant_gstin',
  GSTIN_LEGACY: 'mezban_gstin',
  DB_VERSION: 'mezban_room_db_version',

  // Ledgers
  CUSTOMER_KHATA: 'mezbaan_customer_khata_tx',
  STAFF_KHATA: 'mezbaan_staff_khata_entries',
  SALARY_PAYMENTS: 'mezbaan_staff_salary_payments',
  ATTENDANCE: 'mezbaan_staff_attendance',
  PURCHASE_CATALOG: 'mezbaan_purchase_catalog_v1',
  PURCHASE_LEDGER: 'mezbaan_daily_purchase_ledger_v1',
  ITEM_RECIPES: 'mezbaan_item_recipes_v1',
  RECIPE_RAW_UNITS: 'mezbaan_recipe_raw_units_v1',
  OVERHEAD_BY_MONTH: 'mezbaan_profit_overhead_by_month_v1',
  OVERHEAD_LEGACY: 'mezbaan_profit_overhead_v1',

  // Phase 3. Credentials (PIN hashes, lockout) are never put in backups.
  STAFF_CREDENTIALS: 'mezbaan_staff_credentials',
  // Append-only audit log (exported in file backups; never restored over).
  AUDIT_LOG: 'mezbaan_audit_log',

  // Phase 4a: 'sale' = khata sales are revenue on the sale day (after the
  // approved conversion); absent/'payment' = old way (revenue when paid).
  KHATA_REVENUE_MODE: 'mezbaan_khata_revenue_mode',
  // Bills removed or changed by the conversion, kept for reference.
  KHATA_CONVERSION_ARCHIVE: 'mezbaan_khata_conversion_archive',

  // Phase 4b: refunds (separate entries linked to the original bill).
  REFUNDS: 'mezbaan_refunds',

  // Phase 4c: expense book (replaces the single monthly overhead number).
  EXPENSES: 'mezbaan_expenses',

  // Phase 4d: suppliers and payments to them.
  SUPPLIERS: 'mezbaan_suppliers',
  SUPPLIER_PAYMENTS: 'mezbaan_supplier_payments',

  // Phase 4e: daily closings (cash count per day).
  DAY_CLOSINGS: 'mezbaan_day_closings',

  // Phase 5: stock counts, wastage and adjustments (never deleted).
  STOCK_MOVES: 'mezbaan_stock_moves',

  // Phase 7a: custom voice names for menu items, { [menuItemId]: string[] }.
  MENU_ALIASES: 'mezbaan_menu_aliases',

  // Older menu copies some devices still have; read-only, used to match
  // recipes for bills of renamed items.
  MENU_ITEMS_OLD_COPIES: ['mezbaan_menu_items', 'mezbaan_menu_items_v1'] as const,

  // Device preferences (stay on this phone; not business records)
  DARK_MODE: 'mezbaan_dark_mode',
  GOOGLE_SHEET_URL: 'mezbaan_google_sheet_url',
  ACTIVE_PRINTER_ID: 'mezbaan_active_printer_id',
  AUTO_PRINT: 'mezbaan_auto_print_order',
  DEFAULT_PAPER_WIDTH: 'mezbaan_default_paper_width',
  // Phase 7b: voice billing language on this phone ('hi-IN' or 'en-IN').
  VOICE_LANGUAGE: 'mezbaan_voice_language',

  // Internal (Phase 2d): JSON list of business keys whose localStorage copy
  // is older than SQLite (copy did not fit). Not business data itself.
  LS_STALE_MARKER: 'mezbaan_sqlite_ls_stale'
} as const;

/** Keys that hold device preferences only. Everything else is business data. */
export const DEVICE_PREF_KEYS: readonly string[] = [
  KEYS.DARK_MODE,
  KEYS.GOOGLE_SHEET_URL,
  KEYS.ACTIVE_PRINTER_ID,
  KEYS.AUTO_PRINT,
  KEYS.DEFAULT_PAPER_WIDTH,
  KEYS.VOICE_LANGUAGE
];

export function isDevicePrefKey(key: string): boolean {
  return DEVICE_PREF_KEYS.includes(key);
}

/** Business data: every app key except device preferences. */
export function isBusinessKey(key: string): boolean {
  if (isDevicePrefKey(key) || key === KEYS.LS_STALE_MARKER) return false;
  return key.startsWith('mezban_') || key.startsWith('mezbaan_') || (KEYS.GST_RATE_LEGACY as readonly string[]).includes(key);
}
