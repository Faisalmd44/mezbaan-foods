import { appendAuditThrottled } from '../audit/audit';
import { kv } from '../data/persistence';
import { KEYS } from '../data/keys';

export interface PurchaseCatalogItem {
  id: string;
  name: string;
  unitHint: string;
  defaultRate: number; // 0 means blank / variable
  /** Phase 4d: usual supplier (last one chosen for this item). */
  supplierId?: string;
  /** Phase 5: stock unit, base units per purchase unit, reorder level (base units). */
  baseUnit?: 'kg' | 'g' | 'pc' | 'l' | 'ml';
  packSize?: number;
  reorderLevel?: number;
}

/** Phase 4d: how a purchase row was paid. Missing = CASH. */
export type PurchasePaidBy = 'CASH' | 'UPI' | 'CREDIT';

export interface DailyPurchaseEntry {
  itemId: string;
  qty: number;
  rate: number;
  /** Phase 4d */
  paidBy?: PurchasePaidBy;
  supplierId?: string;
}

export type DailyPurchaseLedger = Record<string, Record<string, DailyPurchaseEntry>>;

const CATALOG_KEY = KEYS.PURCHASE_CATALOG;
const LEDGER_KEY = KEYS.PURCHASE_LEDGER;

export const DEFAULT_PURCHASE_CATALOG: PurchaseCatalogItem[] = [
  { id: 'p_french_fries', name: 'French fries', unitHint: 'pack', defaultRate: 300 },
  { id: 'p_peri_peri', name: 'Peri peri', unitHint: 'pack', defaultRate: 150 },
  { id: 'p_burger_buns_4', name: 'Burger buns 4 pcs', unitHint: '4 pcs', defaultRate: 45 },
  { id: 'p_burger_bun_6', name: 'Burger bun 6pcs', unitHint: '6 pcs', defaultRate: 60 },
  { id: 'p_maida', name: 'Maida', unitHint: 'per kg', defaultRate: 38 },
  { id: 'p_neebu', name: 'Neebu', unitHint: 'per pc', defaultRate: 5 },
  { id: 'p_onion', name: 'Onion', unitHint: 'per kg', defaultRate: 60 },
  { id: 'p_mozzarella', name: 'Mozzarella cheese', unitHint: '450-500', defaultRate: 475 },
  { id: 'p_tortilla', name: 'Tortilla 8.5"', unitHint: 'per packet', defaultRate: 80 },
  { id: 'p_ketchup_sachet', name: 'Ketchup sachet', unitHint: 'per pack', defaultRate: 65 },
  { id: 'p_breadcrumbs', name: 'Breadcrumbs', unitHint: 'pack', defaultRate: 120 },
  { id: 'p_veg_mayo', name: 'Veg mayo', unitHint: 'pack', defaultRate: 100 },
  { id: 'p_burger_mayo', name: 'Burger mayo', unitHint: 'pack', defaultRate: 200 },
  { id: 'p_oregano_500', name: 'Origano packet 500grm', unitHint: 'pack', defaultRate: 180 },
  { id: 'p_tandoori_mayo', name: 'Tandoori mayo', unitHint: 'pack', defaultRate: 160 },
  { id: 'p_cheese_spread', name: 'Cheese spread', unitHint: 'pack', defaultRate: 180 },
  { id: 'p_m_pizza_box', name: 'M Pizza box 50 pack', unitHint: '50 pack', defaultRate: 240 },
  { id: 'p_s_pizza_box', name: 'S pizza Box 50 pack', unitHint: '50 pack', defaultRate: 180 },
  { id: 'p_jalapeno', name: 'Jalapeño', unitHint: 'pack', defaultRate: 100 },
  { id: 'p_red_paprika', name: 'Red peprika 800gm', unitHint: '800gm', defaultRate: 110 },
  { id: 'p_sweetcorn', name: 'Sweetcorn 1kg', unitHint: '1kg', defaultRate: 100 },
  { id: 'p_veg_patty', name: 'Veg patty frozen', unitHint: 'pack', defaultRate: 220 },
  { id: 'p_garlic_powder', name: 'Garlic powder 100gm', unitHint: '100gm', defaultRate: 50 },
  { id: 'p_onion_powder', name: 'Onion powder 100gm', unitHint: '100gm', defaultRate: 50 },
  { id: 'p_ginger_powder', name: 'Ginger powder 100gm', unitHint: '100gm', defaultRate: 100 },
  { id: 'p_fries_envelope', name: 'Fries paper envelope 1kg', unitHint: '1kg', defaultRate: 120 },
  { id: 'p_wooden_fork', name: 'Wooden fork 100 pc', unitHint: '100 pc', defaultRate: 110 },
  { id: 'p_pizza_dough', name: 'Pizza dough 190gm', unitHint: '6pcs', defaultRate: 180 },
  { id: 'p_choco_lava', name: 'Choco lava 12pc', unitHint: '12pc', defaultRate: 450 },
  { id: 'p_lettuce', name: 'Lettuce 200gm', unitHint: '200gm', defaultRate: 40 },
  { id: 'p_bread_sandwich', name: 'Bread sandwich', unitHint: 'pack', defaultRate: 30 },
  { id: 'p_chicken_boneless', name: 'Chicken boneless', unitHint: 'per kg', defaultRate: 280 },
  { id: 'p_chicken_wings', name: 'Chicken wings', unitHint: 'per kg', defaultRate: 260 },
  { id: 'p_poly_pizza_m', name: 'Polly bag for pizza M', unitHint: 'pack', defaultRate: 0 },
  { id: 'p_poly_pizza_s', name: 'Polly bag for pizza S', unitHint: 'pack', defaultRate: 0 },
  { id: 'p_poly_burger', name: 'Polly bag for burger', unitHint: 'pack', defaultRate: 0 },
  { id: 'p_alu_450', name: 'Aluminum container 450ml', unitHint: 'pack', defaultRate: 290 },
  { id: 'p_alu_660', name: 'Aluminum container 660ml', unitHint: 'pack', defaultRate: 430 },
  { id: 'p_campa_10', name: 'Campa cold drink 10/-', unitHint: 'pack', defaultRate: 240 }
];

export function loadPurchaseCatalog(): PurchaseCatalogItem[] {
  try {
    const raw = kv.getItem(CATALOG_KEY);
    if (!raw) {
      kv.setItem(CATALOG_KEY, JSON.stringify(DEFAULT_PURCHASE_CATALOG));
      return DEFAULT_PURCHASE_CATALOG;
    }
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) && parsed.length > 0 ? parsed : DEFAULT_PURCHASE_CATALOG;
  } catch {
    return DEFAULT_PURCHASE_CATALOG;
  }
}

export function savePurchaseCatalog(list: PurchaseCatalogItem[]): void {
  kv.setItem(CATALOG_KEY, JSON.stringify(list));
  appendAuditThrottled('purchase.catalog', 60_000, 'purchase.catalog.edit', { details: { items: list.length } });
}

export function loadPurchaseLedger(): DailyPurchaseLedger {
  try {
    const raw = kv.getItem(LEDGER_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

/** Saved on every keystroke, so the audit log gets at most one 'edited' entry per day's ledger per minute. */
export function savePurchaseLedger(ledger: DailyPurchaseLedger): void {
  const before = loadPurchaseLedger();
  kv.setItem(LEDGER_KEY, JSON.stringify(ledger));
  for (const date of new Set([...Object.keys(before), ...Object.keys(ledger)])) {
    if (JSON.stringify(before[date] ?? null) !== JSON.stringify(ledger[date] ?? null)) {
      appendAuditThrottled(`purchase.${date}`, 60_000, 'purchase.edit', { target: date });
    }
  }
}
