import { appendAuditThrottled } from '../audit/audit';
import { kv } from '../data/persistence';
import { KEYS } from '../data/keys';

export interface RecipeIngredientLine {
  id: string;
  purchaseItemId: string;
  name: string;
  unitHint: string;
  rate: number;
  qtyUsed: number;
}

export interface ItemRecipe {
  menuItemId: number;
  ingredients: RecipeIngredientLine[];
  packagingCost: number;
  updatedAt: number;
}

export type RecipeMap = Record<number, ItemRecipe>;

export interface RecipeRawUnitItem {
  id: string;
  name: string;
  unit: string;
  unitRate: number;
  /** Phase 5: purchase item this ingredient comes from, and base units used per 1 ingredient unit. */
  stockItemId?: string;
  stockQty?: number;
}

const RECIPE_STORAGE_KEY = KEYS.ITEM_RECIPES;
const RECIPE_RAW_UNITS_KEY = KEYS.RECIPE_RAW_UNITS;

export const DEFAULT_RECIPE_RAW_UNITS: RecipeRawUnitItem[] = [
  { id: 'ru_veg_patty', name: 'Veg Patty', unit: '1 pc', unitRate: 15 },
  { id: 'ru_chicken_patty', name: 'Chicken Patty', unit: '1 pc', unitRate: 28 },
  { id: 'ru_paneer_patty', name: 'Paneer Patty / Slice', unit: '1 pc', unitRate: 25 },
  { id: 'ru_burger_bun', name: 'Burger Bun', unit: '1 pc', unitRate: 10 },
  { id: 'ru_cheese_slice', name: 'Cheese Slice', unit: '1 pc', unitRate: 12 },
  { id: 'ru_mayo_portion', name: 'Mayo & Sauces', unit: '1 portion', unitRate: 5 },
  { id: 'ru_veggies_portion', name: 'Onion / Lettuce / Tomato', unit: '1 portion', unitRate: 4 },
  { id: 'ru_fries_portion', name: 'French Fries (1 serving)', unit: '100 gm', unitRate: 18 },
  { id: 'ru_pizza_base_s', name: 'Pizza Base (Small 7")', unit: '1 pc', unitRate: 22 },
  { id: 'ru_pizza_base_m', name: 'Pizza Base (Medium 10")', unit: '1 pc', unitRate: 35 },
  { id: 'ru_mozzarella_50g', name: 'Mozzarella Cheese (50gm)', unit: '50 gm', unitRate: 24 },
  { id: 'ru_tortilla_wrap', name: 'Tortilla Wrap 8.5"', unit: '1 pc', unitRate: 10 },
  { id: 'ru_sandwich_bread', name: 'Sandwich Bread (2 slices)', unit: '2 slices', unitRate: 8 },
  { id: 'ru_chicken_boneless_100g', name: 'Chicken Boneless (100gm)', unit: '100 gm', unitRate: 28 },
  { id: 'ru_momos_plate', name: 'Momos (1 plate / 8 pcs)', unit: '8 pcs', unitRate: 28 },
  { id: 'ru_burger_box', name: 'Burger Wrapper / Box', unit: '1 pc', unitRate: 4 },
  { id: 'ru_pizza_box', name: 'Pizza Box', unit: '1 pc', unitRate: 6 }
];

export function loadRecipeRawUnits(): RecipeRawUnitItem[] {
  try {
    const raw = kv.getItem(RECIPE_RAW_UNITS_KEY);
    if (!raw) {
      kv.setItem(RECIPE_RAW_UNITS_KEY, JSON.stringify(DEFAULT_RECIPE_RAW_UNITS));
      return DEFAULT_RECIPE_RAW_UNITS;
    }
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) && parsed.length > 0 ? parsed : DEFAULT_RECIPE_RAW_UNITS;
  } catch {
    return DEFAULT_RECIPE_RAW_UNITS;
  }
}

export function saveRecipeRawUnits(list: RecipeRawUnitItem[]): void {
  kv.setItem(RECIPE_RAW_UNITS_KEY, JSON.stringify(list));
  appendAuditThrottled('recipe.units', 60_000, 'recipe.units.edit');
}

export function loadItemRecipes(): RecipeMap {
  try {
    const raw = kv.getItem(RECIPE_STORAGE_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

export function saveItemRecipes(map: RecipeMap): void {
  kv.setItem(RECIPE_STORAGE_KEY, JSON.stringify(map));
  appendAuditThrottled('recipes', 60_000, 'recipe.edit');
}

export function calculateRecipeCost(recipe?: ItemRecipe): number {
  if (!recipe) return 0;
  const ingSum = (recipe.ingredients || []).reduce(
    (sum, line) => sum + (Number(line.rate) || 0) * (Number(line.qtyUsed) || 0),
    0
  );
  return Math.round((ingSum + (Number(recipe.packagingCost) || 0)) * 100) / 100;
}
