// Menu management (stock, availability, recipe cost). Phase 6h: rebuilt with
// the kit; the handlers and stock rules (src/menu/menuView.ts) are unchanged.
import React, { useState } from 'react';
import { Category, MenuItem } from '../types';
import { formatPrice } from '../utils/format';
import { loadItemRecipes, saveItemRecipes, calculateRecipeCost, loadRecipeRawUnits, RecipeRawUnitItem, RecipeMap, RecipeIngredientLine } from '../utils/recipeCosting';
import { FoodItemImage } from './FoodItemImage';
import {
  getLowStockThreshold,
  saveLowStockThreshold
} from '../data/storage';
import { Plus, Minus, Utensils, AlertTriangle, AlertCircle, SlidersVertical, Package, Layers, CheckCircle2, RotateCcw, Calculator, Trash2, Mic, X } from 'lucide-react';
import { autoAliases, loadCustomAliases, setCustomAliases, type AliasMap } from '../voice/aliases';
import { filterMenu, marginPct, stockCounts, stockOfItem, stockStatus, type MenuStockFilter } from '../menu/menuView';
import { Badge, Button, Card, Chip, EmptyState, Input, Modal, Switch, cn } from '../ui';
import { FOCUS_RING, PRESS, inputClass } from '../ui/styles';

interface MenuManageScreenProps {
  categories: Category[];
  menuItems: MenuItem[];
  onToggleAvailability: (itemId: number) => void;
  onAddItem: (categoryId: number, name: string, price: number, isVeg: boolean, stockQuantity?: number, imageUrl?: string) => void;
  onDeleteItem?: (itemId: number) => void;
  onUpdateStock?: (itemId: number, newStock: number) => void;
  onResetOfficialMenu?: () => void;
}

type StockFilter = MenuStockFilter;

export const MenuManageScreen: React.FC<MenuManageScreenProps> = ({
  categories,
  menuItems,
  onToggleAvailability,
  onAddItem,
  onDeleteItem,
  onUpdateStock,
  onResetOfficialMenu
}) => {
  const [showAddDialog, setShowAddDialog] = useState(false);
  const [selectedCategoryFilter, setSelectedCategoryFilter] = useState<number | null>(null);
  const [statusFilter, setStatusFilter] = useState<StockFilter>('ALL');

  const [lowStockThreshold, setLowStockThreshold] = useState<number>(() => getLowStockThreshold());
  const [showThresholdConfig, setShowThresholdConfig] = useState(false);

  // Automatic Recipe Cost Calculator states
  const [recipes, setRecipes] = useState<RecipeMap>(() => loadItemRecipes());
  const [rawUnitCatalog, setRawUnitCatalog] = useState<RecipeRawUnitItem[]>(() => loadRecipeRawUnits());
  const [recipeModalItem, setRecipeModalItem] = useState<MenuItem | null>(null);
  const [deleteConfirmItem, setDeleteConfirmItem] = useState<MenuItem | null>(null);
  // Phase 7a: voice names for the AI assistant.
  const [customAliases, setCustomAliasesState] = useState<AliasMap>(() => loadCustomAliases());
  const [aliasItem, setAliasItem] = useState<MenuItem | null>(null);
  const [aliasDraft, setAliasDraft] = useState<string[]>([]);
  const [aliasInput, setAliasInput] = useState('');
  const [aliasError, setAliasError] = useState<string | null>(null);
  const autoNames = React.useMemo(() => autoAliases(menuItems), [menuItems]);
  const openAliases = (item: MenuItem) => {
    setAliasItem(item);
    setAliasDraft(customAliases[String(item.id)] ?? []);
    setAliasInput('');
    setAliasError(null);
  };
  const addAliasDraft = () => {
    const t = aliasInput.trim();
    if (!t) return;
    setAliasDraft((prev) => (prev.some((x) => x.toLowerCase() === t.toLowerCase()) ? prev : [...prev, t]));
    setAliasInput('');
    setAliasError(null);
  };
  const saveAliases = () => {
    if (!aliasItem) return;
    const pending = aliasInput.trim() ? [...aliasDraft, aliasInput.trim()] : aliasDraft;
    const r = setCustomAliases(aliasItem, pending, menuItems);
    if (!r.ok) {
      setAliasError(r.error);
      return;
    }
    setCustomAliasesState(loadCustomAliases());
    setAliasItem(null);
  };
  const [draftIngredients, setDraftIngredients] = useState<RecipeIngredientLine[]>([]);
  const [draftPackaging, setDraftPackaging] = useState<string>('0');
  const [selectedIngId, setSelectedIngId] = useState<string>(() => loadRecipeRawUnits()[0]?.id || '');
  const [ingQtyInput, setIngQtyInput] = useState<string>('1');

  const [name, setName] = useState('');
  const [priceText, setPriceText] = useState('');
  const [categoryId, setCategoryId] = useState<number>(categories[0]?.id || 1);
  const [isVeg, setIsVeg] = useState(true);
  const [initialStockText, setInitialStockText] = useState('20');
  const [imageUrl, setImageUrl] = useState('');
  const [error, setError] = useState<string | null>(null);

  const openRecipeModal = (item: MenuItem) => {
    const latestUnits = loadRecipeRawUnits();
    setRawUnitCatalog(latestUnits);
    const existing = recipes[item.id];
    setRecipeModalItem(item);
    setDraftIngredients(existing?.ingredients ? [...existing.ingredients] : []);
    setDraftPackaging(existing?.packagingCost ? String(existing.packagingCost) : '0');
    setSelectedIngId(latestUnits[0]?.id || '');
    setIngQtyInput('1');
  };

  const handleAddIngredientLine = () => {
    const cat = rawUnitCatalog.find((p) => p.id === selectedIngId);
    const qty = parseFloat(ingQtyInput);
    if (!cat || isNaN(qty) || qty <= 0) return;
    setDraftIngredients((prev) => [
      ...prev,
      {
        id: `ing_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        purchaseItemId: cat.id,
        name: cat.name,
        unitHint: cat.unit,
        rate: Number(cat.unitRate) || 0,
        qtyUsed: qty
      }
    ]);
    setIngQtyInput('1');
  };

  const handleSaveRecipe = () => {
    if (!recipeModalItem) return;
    const pkg = parseFloat(draftPackaging);
    const updated: RecipeMap = {
      ...recipes,
      [recipeModalItem.id]: {
        menuItemId: recipeModalItem.id,
        ingredients: draftIngredients,
        packagingCost: !isNaN(pkg) && pkg >= 0 ? pkg : 0,
        updatedAt: Date.now()
      }
    };
    setRecipes(updated);
    saveItemRecipes(updated);
    setRecipeModalItem(null);
  };

  const handleThresholdChange = (newVal: number) => {
    const clamped = Math.max(1, Math.min(100, newVal));
    setLowStockThreshold(clamped);
    saveLowStockThreshold(clamped);
  };

  const counts = stockCounts(menuItems, lowStockThreshold);
  const filteredItems = filterMenu(menuItems, selectedCategoryFilter, statusFilter, lowStockThreshold);

  const handleSaveItem = (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!name.trim()) {
      setError('Please provide an item name');
      return;
    }
    const p = parseFloat(priceText);
    if (isNaN(p) || p <= 0) {
      setError('Please provide a valid price');
      return;
    }

    const stock = parseInt(initialStockText, 10);
    const validStock = isNaN(stock) || stock < 0 ? 20 : stock;

    onAddItem(categoryId, name.trim(), p, isVeg, validStock, imageUrl.trim() || undefined);
    setShowAddDialog(false);
    setName('');
    setPriceText('');
    setInitialStockText('20');
    setImageUrl('');
    setError(null);
  };

  const rupees = (n: number) => `₹${formatPrice(n)}`;
  const stockFilters: { id: StockFilter; label: string; value: number; icon: React.FC<{ className?: string }>; tone: string; onTone: string }[] = [
    { id: 'ALL', label: 'All items', value: counts.total, icon: Layers, tone: 'text-ink', onTone: 'border-ink bg-ink text-surface' },
    { id: 'LOW_STOCK', label: `Low (≤${lowStockThreshold})`, value: counts.low, icon: AlertTriangle, tone: counts.low ? 'text-warning' : 'text-ink', onTone: 'border-warning bg-warning-soft text-warning' },
    { id: 'OUT_OF_STOCK', label: 'Out of stock', value: counts.out, icon: AlertCircle, tone: counts.out ? 'text-danger' : 'text-ink', onTone: 'border-danger bg-danger-soft text-danger' },
  ];

  return (
    <div className="pos-content-scroll bg-canvas">
      <div className="mx-auto w-full max-w-4xl space-y-4 px-4 pt-4 sm:px-6 sm:pt-6">
        {/* Header */}
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-[22px] font-bold leading-8 tracking-tight text-ink">Menu</h2>
            <p className="text-[13px] text-muted">Dishes, stock counts, availability and recipe cost</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="secondary"
              aria-expanded={showThresholdConfig}
              leftIcon={<SlidersVertical className="h-4 w-4" />}
              onClick={() => setShowThresholdConfig(!showThresholdConfig)}
            >
              Warn at {lowStockThreshold}
            </Button>
            <Button leftIcon={<Plus className="h-4 w-4" />} onClick={() => setShowAddDialog(true)}>
              New item
            </Button>
          </div>
        </div>

        {showThresholdConfig && (
          <Card padding="lg" className="space-y-3">
            <div>
              <p className="flex items-center gap-1.5 text-sm font-semibold text-ink">
                <AlertTriangle className="h-4 w-4 text-warning" /> Low stock warning
              </p>
              <p className="text-[13px] text-muted">Items at or below this count get the warning badge in Billing and here.</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center rounded-control border border-line bg-surface">
                <Button variant="ghost" size="icon" aria-label="One less" onClick={() => handleThresholdChange(lowStockThreshold - 1)} disabled={lowStockThreshold <= 1}>
                  <Minus className="h-4 w-4" />
                </Button>
                <span className="min-w-16 text-center text-sm font-bold tabular-nums text-ink" aria-live="polite">
                  {lowStockThreshold} <span className="font-normal text-muted">units</span>
                </span>
                <Button variant="ghost" size="icon" aria-label="One more" onClick={() => handleThresholdChange(lowStockThreshold + 1)} disabled={lowStockThreshold >= 100}>
                  <Plus className="h-4 w-4" />
                </Button>
              </div>
              {[3, 5, 8, 10].map((preset) => (
                <Chip key={preset} selected={lowStockThreshold === preset} onClick={() => handleThresholdChange(preset)} className="px-3.5 tabular-nums">
                  {preset}
                </Chip>
              ))}
            </div>
          </Card>
        )}

        {/* Stock filter tiles */}
        <div className="grid grid-cols-3 gap-2" role="group" aria-label="Stock filter">
          {stockFilters.map(({ id, label, value, icon: Icon, tone, onTone }) => {
            const on = statusFilter === id;
            return (
              <button
                key={id}
                type="button"
                aria-pressed={on}
                onClick={() => setStatusFilter(id)}
                className={cn('min-h-[64px] rounded-card border px-3 py-2 text-left', FOCUS_RING, PRESS, on ? onTone : 'border-line bg-surface hover:border-line-strong')}
              >
                <span className="flex items-center justify-between gap-1">
                  <span className={cn('text-[12px] font-medium', on ? '' : 'text-muted')}>{label}</span>
                  <Icon className={cn('h-4 w-4 shrink-0', on ? '' : tone)} />
                </span>
                <span className={cn('mt-0.5 block text-xl font-bold tabular-nums', on ? '' : tone)}>{value}</span>
              </button>
            );
          })}
        </div>

        {/* Categories */}
        <div className="no-scrollbar -mx-1 flex gap-2 overflow-x-auto px-1" role="group" aria-label="Category">
          <Chip selected={selectedCategoryFilter === null} onClick={() => setSelectedCategoryFilter(null)}>
            All
          </Chip>
          {categories.map((cat) => (
            <Chip key={cat.id} selected={selectedCategoryFilter === cat.id} onClick={() => setSelectedCategoryFilter(cat.id)}>
              {cat.name} <span className="tabular-nums opacity-70">{menuItems.filter((i) => i.categoryId === cat.id).length}</span>
            </Chip>
          ))}
        </div>

        {(statusFilter !== 'ALL' || selectedCategoryFilter !== null) && (
          <div className="flex items-center justify-between gap-3 text-[13px] text-muted">
            <span className="tabular-nums">
              Showing <strong className="font-semibold text-ink">{filteredItems.length}</strong>{' '}
              {statusFilter === 'LOW_STOCK' ? 'low stock ' : statusFilter === 'OUT_OF_STOCK' ? 'out of stock ' : ''}items
            </span>
            <Button
              variant="ghost"
              className="-mr-3 text-brand-text"
              onClick={() => {
                setStatusFilter('ALL');
                setSelectedCategoryFilter(null);
              }}
            >
              Clear filters
            </Button>
          </div>
        )}

        {/* Items */}
        {filteredItems.length === 0 ? (
          <Card padding="none">
            <EmptyState
              icon={<CheckCircle2 />}
              title="No items here"
              description={
                statusFilter === 'LOW_STOCK'
                  ? `All items have more than ${lowStockThreshold} in stock.`
                  : statusFilter === 'OUT_OF_STOCK'
                  ? 'No items are out of stock.'
                  : 'No items match this filter.'
              }
            />
          </Card>
        ) : (
          <Card padding="none">
            <ul className="divide-y divide-line">
              {filteredItems.map((item) => {
                const categoryName = categories.find((c) => c.id === item.categoryId)?.name || '';
                const quantity = stockOfItem(item);
                const status = stockStatus(item, lowStockThreshold);
                const on = item.isAvailable && quantity > 0;
                const rCost = calculateRecipeCost(recipes[item.id]);
                const margin = marginPct(item.price, rCost);
                return (
                  <li
                    key={item.id}
                    className={cn('flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center', status === 'LOW' && 'bg-warning-soft/60', status === 'OUT' && 'bg-danger-soft/40')}
                  >
                    <div className="flex min-w-0 flex-1 items-center gap-3">
                      <FoodItemImage
                        name={item.name}
                        isVeg={item.isVeg}
                        categoryId={item.categoryId}
                        imageUrl={item.imageUrl}
                        aspectRatio="thumb"
                        className={cn('h-12 w-12 shrink-0 rounded-control border-line', status === 'OUT' && 'grayscale')}
                      />
                      <div className="min-w-0 flex-1">
                        <p className="flex flex-wrap items-center gap-1.5">
                          <span className="truncate text-sm font-semibold text-ink">{item.name}</span>
                          <Badge size="sm" tone="neutral">
                            {categoryName}
                          </Badge>
                          {status === 'LOW' && (
                            <Badge size="sm" tone="warning">
                              {quantity} left
                            </Badge>
                          )}
                          {status === 'OUT' && (
                            <Badge size="sm" tone="danger">
                              Out of stock
                            </Badge>
                          )}
                        </p>
                        <p className="mt-1 flex flex-wrap items-center gap-2">
                          <span className="text-sm font-bold tabular-nums text-ink">{rupees(item.price)}</span>
                          <button
                            type="button"
                            onClick={() => openRecipeModal(item)}
                            className={cn('inline-flex min-h-[32px] items-center rounded-full', FOCUS_RING)}
                            aria-label={rCost > 0 ? `Recipe cost ${rupees(rCost)}, ${margin}% margin. Edit` : `Add recipe cost for ${item.name}`}
                          >
                            <Badge size="sm" tone={rCost > 0 ? (margin < 40 ? 'danger' : 'success') : 'brand'}>
                              <Calculator className="h-3 w-3" />
                              {rCost > 0 ? `Cost ${rupees(rCost)} · ${margin}%` : 'Add recipe cost'}
                            </Badge>
                          </button>
                          <button
                            type="button"
                            onClick={() => openAliases(item)}
                            className={cn('inline-flex min-h-[32px] items-center rounded-full', FOCUS_RING)}
                            aria-label={`Voice names for ${item.name}`}
                          >
                            <Badge size="sm" tone={(customAliases[String(item.id)]?.length ?? 0) > 0 ? 'info' : 'neutral'}>
                              <Mic className="h-3 w-3" />
                              {(customAliases[String(item.id)]?.length ?? 0) > 0 ? `${customAliases[String(item.id)].length} voice names` : 'Voice names'}
                            </Badge>
                          </button>
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-2 sm:justify-end">
                      <div className="flex items-center rounded-control border border-line bg-surface" aria-label={`Stock for ${item.name}`}>
                        <Button variant="ghost" size="icon" aria-label={`One less ${item.name}`} onClick={() => onUpdateStock?.(item.id, Math.max(0, quantity - 1))} disabled={quantity <= 0}>
                          <Minus className="h-4 w-4" />
                        </Button>
                        <span
                          className={cn('w-10 text-center text-sm font-bold tabular-nums', status === 'LOW' ? 'text-warning' : status === 'OUT' ? 'text-danger' : 'text-ink')}
                        >
                          {quantity}
                        </span>
                        <Button variant="ghost" size="icon" aria-label={`One more ${item.name}`} onClick={() => onUpdateStock?.(item.id, quantity + 1)}>
                          <Plus className="h-4 w-4" />
                        </Button>
                      </div>
                      <div className="flex items-center gap-1">
                        {onDeleteItem && (
                          <Button variant="ghost" size="icon" aria-label={`Delete ${item.name}`} onClick={() => setDeleteConfirmItem(item)}>
                            <Trash2 className="h-4 w-4 text-danger" />
                          </Button>
                        )}
                        <span className={cn('hidden text-[12px] font-semibold sm:inline', on ? 'text-success' : 'text-danger')}>{on ? 'On' : 'Off'}</span>
                        <Switch checked={on} onChange={() => onToggleAvailability(item.id)} label={on ? `Switch ${item.name} off` : `Switch ${item.name} on`} />
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          </Card>
        )}

        {onResetOfficialMenu && (
          <Card padding="lg">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-sm font-semibold text-ink">Reset to the official menu</p>
                <p className="text-[13px] text-muted">Replaces the menu with the official MEZBAAN dishes and photos. Bills and sales are not touched.</p>
              </div>
              <Button
                variant="secondary"
                leftIcon={<RotateCcw className="h-4 w-4" />}
                onClick={() => {
                  if (window.confirm('Reset to the official MEZBAAN menu? Items you added and their stock counts are replaced. Bills and sales stay.')) {
                    onResetOfficialMenu();
                  }
                }}
              >
                Reset menu
              </Button>
            </div>
          </Card>
        )}
      </div>

      {/* Add item */}
      {showAddDialog && (
        <Modal
          open
          size="sm"
          onClose={() => setShowAddDialog(false)}
          title={
            <span className="flex items-center gap-2">
              <Utensils className="h-5 w-5 text-brand" /> New menu item
            </span>
          }
          footer={
            <>
              <Button variant="secondary" onClick={() => setShowAddDialog(false)}>
                Cancel
              </Button>
              <Button size="lg" onClick={() => handleSaveItem()}>
                Save item
              </Button>
            </>
          }
        >
          <form onSubmit={handleSaveItem} className="space-y-4">
            {error && (
              <p role="alert" className="rounded-control border border-danger/25 bg-danger-soft px-3 py-2 text-[13px] font-medium text-danger">
                {error}
              </p>
            )}
            <Input label="Item name" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Crispy Paneer Wrap" />
            <div className="grid grid-cols-2 gap-3">
              <Input label="Price" numeric type="number" step="any" min="0" prefix="₹" value={priceText} onChange={(e) => setPriceText(e.target.value)} placeholder="99" />
              <Input label="Starting stock" numeric type="number" min="0" value={initialStockText} onChange={(e) => setInitialStockText(e.target.value)} placeholder="20" suffix="units" />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="menu-new-category" className="block text-[13px] font-medium text-ink">
                Category
              </label>
              <select id="menu-new-category" value={categoryId} onChange={(e) => setCategoryId(parseInt(e.target.value, 10))} className={inputClass()}>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <p className="mb-1.5 text-[13px] font-medium text-ink">Type</p>
              <div className="grid grid-cols-2 gap-2" role="group" aria-label="Veg or non-veg">
                <Chip block selected={isVeg} onClick={() => setIsVeg(true)} className={cn(isVeg && 'border-success bg-success-soft text-success')}>
                  <span className="h-2.5 w-2.5 rounded-full bg-success" aria-hidden="true" /> Veg
                </Chip>
                <Chip block selected={!isVeg} onClick={() => setIsVeg(false)} className={cn(!isVeg && 'border-danger bg-danger-soft text-danger')}>
                  <span className="h-2.5 w-2.5 rounded-full bg-danger" aria-hidden="true" /> Non-veg
                </Chip>
              </div>
            </div>
            <Input
              label="Photo URL (optional)"
              type="url"
              value={imageUrl}
              onChange={(e) => setImageUrl(e.target.value)}
              placeholder="https://…"
              hint="Leave blank to pick a photo from the item name."
            />
            <button type="submit" className="hidden" aria-hidden="true" tabIndex={-1} />
          </form>
        </Modal>
      )}

      {/* Recipe cost calculator */}
      {recipeModalItem && (() => {
        const pkgNum = parseFloat(draftPackaging) || 0;
        const ingSum = draftIngredients.reduce((s, l) => s + (Number(l.rate) || 0) * (Number(l.qtyUsed) || 0), 0);
        const totalCost = Math.round((ingSum + pkgNum) * 100) / 100;
        const netItemProfit = Math.round((recipeModalItem.price - totalCost) * 100) / 100;
        const margin = recipeModalItem.price > 0 ? Math.round((netItemProfit / recipeModalItem.price) * 100) : 0;
        return (
          <Modal
            open
            size="md"
            onClose={() => setRecipeModalItem(null)}
            title={`Recipe cost: ${recipeModalItem.name}`}
            description={`Selling price ${rupees(recipeModalItem.price)}`}
            footer={
              <>
                <Button variant="secondary" onClick={() => setRecipeModalItem(null)}>
                  Cancel
                </Button>
                <Button size="lg" onClick={handleSaveRecipe}>
                  Save recipe cost
                </Button>
              </>
            }
          >
            <div className="space-y-4">
              <dl className="grid grid-cols-3 gap-2">
                <div className="rounded-control bg-surface-2 px-3 py-2">
                  <dt className="text-[12px] text-muted">Making cost</dt>
                  <dd className="text-sm font-bold tabular-nums text-ink">{rupees(totalCost)}</dd>
                </div>
                <div className="rounded-control bg-surface-2 px-3 py-2">
                  <dt className="text-[12px] text-muted">Profit / item</dt>
                  <dd className={cn('text-sm font-bold tabular-nums', netItemProfit >= 0 ? 'text-success' : 'text-danger')}>{rupees(netItemProfit)}</dd>
                </div>
                <div className="rounded-control bg-surface-2 px-3 py-2">
                  <dt className="text-[12px] text-muted">Margin</dt>
                  <dd className={cn('text-sm font-bold tabular-nums', margin >= 45 ? 'text-success' : margin >= 30 ? 'text-warning' : 'text-danger')}>{margin}%</dd>
                </div>
              </dl>

              <div className="space-y-2">
                <label htmlFor="recipe-ingredient" className="block text-[13px] font-medium text-ink">
                  Add ingredient
                </label>
                {rawUnitCatalog.length === 0 ? (
                  <p className="rounded-control border border-warning/25 bg-warning-soft px-3 py-2 text-[13px] text-ink">
                    No unit rates yet. Add them in Sales → Purchase → Rates first.
                  </p>
                ) : (
                  <div className="flex gap-2">
                    <select id="recipe-ingredient" value={selectedIngId} onChange={(e) => setSelectedIngId(e.target.value)} className={cn(inputClass(), 'min-w-0 flex-1')}>
                      {rawUnitCatalog.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name} (₹{p.unitRate} / {p.unit})
                        </option>
                      ))}
                    </select>
                    <input
                      type="number"
                      step="any"
                      min="0"
                      inputMode="decimal"
                      aria-label="Quantity used"
                      value={ingQtyInput}
                      onChange={(e) => setIngQtyInput(e.target.value)}
                      placeholder="Qty"
                      className={cn(inputClass({ numeric: true }), 'w-20 text-center font-bold')}
                    />
                    <Button variant="secondary" size="icon" aria-label="Add ingredient" onClick={handleAddIngredientLine}>
                      <Plus className="h-4 w-4" />
                    </Button>
                  </div>
                )}
                <p className="text-[12px] text-muted">Rates come from Sales → Purchase → Rates (one piece / portion).</p>
              </div>

              {draftIngredients.length === 0 ? (
                <p className="rounded-control border border-dashed border-line px-3 py-4 text-center text-[13px] text-muted">No ingredients yet.</p>
              ) : (
                <ul className="divide-y divide-line rounded-control border border-line">
                  {draftIngredients.map((line) => (
                    <li key={line.id} className="flex items-center gap-2 py-1.5 pl-3 pr-1">
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[13px] font-semibold text-ink">{line.name}</p>
                        <p className="text-[12px] text-muted tabular-nums">
                          {line.qtyUsed} × ₹{line.rate} ({line.unitHint})
                        </p>
                      </div>
                      <span className="text-[13px] font-semibold tabular-nums text-ink">{rupees(line.qtyUsed * line.rate)}</span>
                      <Button variant="ghost" size="icon" aria-label={`Remove ${line.name}`} onClick={() => setDraftIngredients((prev) => prev.filter((x) => x.id !== line.id))}>
                        <Trash2 className="h-4 w-4 text-danger" />
                      </Button>
                    </li>
                  ))}
                </ul>
              )}

              <Input
                label="Packaging / gas / extra cost"
                numeric
                type="number"
                step="any"
                min="0"
                prefix="₹"
                value={draftPackaging}
                onChange={(e) => setDraftPackaging(e.target.value)}
                placeholder="e.g. 8"
              />
            </div>
          </Modal>
        );
      })()}

      {/* Phase 7a: voice names */}
      {aliasItem && (
        <Modal
          open
          size="sm"
          onClose={() => setAliasItem(null)}
          title={`Voice names: ${aliasItem.name}`}
          description="Words the AI assistant understands for this dish, in any language or spelling (e.g. ZB, zingar, ज़िंगर)."
          footer={
            <>
              <Button variant="secondary" onClick={() => setAliasItem(null)}>
                Cancel
              </Button>
              <Button size="lg" onClick={saveAliases}>
                Save
              </Button>
            </>
          }
        >
          <div className="space-y-4">
            <div>
              <p className="mb-1.5 text-[13px] font-medium text-ink">Understood already</p>
              <div className="flex flex-wrap gap-1.5">
                {[aliasItem.name.toLowerCase(), ...(autoNames.get(aliasItem.id) ?? []).filter((a) => a !== aliasItem.name.toLowerCase())].slice(0, 12).map((a) => (
                  <Badge key={a} tone="neutral">
                    {a}
                  </Badge>
                ))}
              </div>
            </div>
            <div>
              <p className="mb-1.5 text-[13px] font-medium text-ink">Your voice names</p>
              {aliasDraft.length === 0 ? (
                <p className="text-[13px] text-muted">None yet.</p>
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {aliasDraft.map((a) => (
                    <span key={a} className="inline-flex items-center gap-1 rounded-full border border-info/20 bg-info-soft py-1 pl-3 pr-1 text-[13px] font-medium text-info">
                      {a}
                      <button
                        type="button"
                        aria-label={`Remove ${a}`}
                        onClick={() => setAliasDraft((prev) => prev.filter((x) => x !== a))}
                        className={cn('inline-flex h-7 w-7 items-center justify-center rounded-full hover:bg-surface', FOCUS_RING)}
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </div>
            <form
              className="flex items-end gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                addAliasDraft();
              }}
            >
              <Input label="Add a voice name" value={aliasInput} onChange={(e) => setAliasInput(e.target.value)} placeholder="e.g. ZB" wrapperClassName="flex-1" maxLength={40} />
              <Button type="submit" variant="secondary" size="icon" aria-label="Add voice name">
                <Plus className="h-4 w-4" />
              </Button>
            </form>
            {aliasError && (
              <p role="alert" className="rounded-control border border-danger/25 bg-danger-soft px-3 py-2 text-[13px] font-medium text-danger">
                {aliasError}
              </p>
            )}
          </div>
        </Modal>
      )}

      {/* Delete confirmation */}
      {deleteConfirmItem && (
        <Modal
          open
          size="sm"
          onClose={() => setDeleteConfirmItem(null)}
          title="Delete menu item?"
          description={`Kya aap sure hain ki aap ${deleteConfirmItem.name} ko menu se permanently delete karna chahte hain? Old bills keep their lines.`}
          footer={
            <>
              <Button variant="secondary" onClick={() => setDeleteConfirmItem(null)}>
                Cancel
              </Button>
              <Button
                variant="danger"
                size="lg"
                leftIcon={<Trash2 className="h-4 w-4" />}
                onClick={() => {
                  if (onDeleteItem) onDeleteItem(deleteConfirmItem.id);
                  setDeleteConfirmItem(null);
                }}
              >
                Yes, delete
              </Button>
            </>
          }
        >
          <div className="flex items-center gap-3 rounded-control bg-surface-2 px-3 py-2">
            <Package className="h-4 w-4 text-muted" />
            <span className="text-[13px] font-semibold text-ink">{deleteConfirmItem.name}</span>
            <span className="ml-auto text-[13px] tabular-nums text-muted">{rupees(deleteConfirmItem.price)}</span>
          </div>
        </Modal>
      )}
    </div>
  );
};
