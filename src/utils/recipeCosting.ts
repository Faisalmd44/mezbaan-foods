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

const RECIPE_STORAGE_KEY = 'mezbaan_item_recipes_v1';

export function loadItemRecipes(): RecipeMap {
  try {
    const raw = localStorage.getItem(RECIPE_STORAGE_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

export function saveItemRecipes(map: RecipeMap): void {
  localStorage.setItem(RECIPE_STORAGE_KEY, JSON.stringify(map));
}

export function calculateRecipeCost(recipe?: ItemRecipe): number {
  if (!recipe) return 0;
  const ingSum = (recipe.ingredients || []).reduce(
    (sum, line) => sum + (Number(line.rate) || 0) * (Number(line.qtyUsed) || 0),
    0
  );
  return Math.round((ingSum + (Number(recipe.packagingCost) || 0)) * 100) / 100;
}
