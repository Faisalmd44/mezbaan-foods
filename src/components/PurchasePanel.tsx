// Phase 6e: Sales → Purchase (daily purchase ledger, recipe unit rates,
// suppliers, stock), rebuilt with the kit. Moved out of SalesScreen; the
// saving rules are unchanged (closed-day check, paid-by chip, usual rates).
import { useMemo, useState, type FC, type FormEvent } from 'react';
import { CalendarDays, Link2, Package, Plus, Search, ShoppingCart, Trash2, Truck, X, Calculator } from 'lucide-react';
import type { BillWithItems } from '../types';
import { formatPrice } from '../utils/format';
import { canChangeNowOn } from '../closing/guards';
import { getTodayStr } from '../utils/customerKhata';
import {
  loadPurchaseCatalog, loadPurchaseLedger, savePurchaseCatalog, savePurchaseLedger,
  type PurchaseCatalogItem, type DailyPurchaseLedger
} from '../utils/dailyPurchase';
import { loadRecipeRawUnits, saveRecipeRawUnits, type RecipeRawUnitItem } from '../utils/recipeCosting';
import { loadSuppliers, setPurchasePayment } from '../suppliers/suppliers';
import { StockPanel, LinkIngredientModal, lowStockCount } from './StockPanel';
import { SuppliersPanel, SupplierPicker } from './SuppliersPanel';
import {
  applyEntryChange, dayTotals, daySales, monthLabel, nextPaidBy, parseTyped, periodTotals, rowRate, rowTotal, visiblePurchaseItems
} from '../purchase/purchaseView';
import { Badge, Button, Card, Chip, EmptyState, Input, cn } from '../ui';
import { FOCUS_RING, inputClass } from '../ui/styles';

const rupees = (n: number) => `₹${formatPrice(n)}`;

type SubTab = 'DAILY' | 'RECIPE_RATES' | 'SUPPLIERS' | 'STOCK';

export function PurchasePanel({ bills }: { bills: BillWithItems[] }) {
  const [purchaseDate, setPurchaseDate] = useState<string>(() => getTodayStr());
  const [catalog, setCatalog] = useState<PurchaseCatalogItem[]>(() => loadPurchaseCatalog());
  const [ledger, setLedger] = useState<DailyPurchaseLedger>(() => loadPurchaseLedger());
  const [search, setSearch] = useState('');
  const [onlyPurchased, setOnlyPurchased] = useState(false);
  const [subTab, setSubTab] = useState<SubTab>('DAILY');
  // Phase 5: stock
  const [linkFor, setLinkFor] = useState<RecipeRawUnitItem | null>(null);
  const [stockTick, setStockTick] = useState(0);
  const lowStock = useMemo(() => lowStockCount(), [stockTick, ledger]);
  // Phase 4d: credit purchase → choose supplier
  const [supplierPickerFor, setSupplierPickerFor] = useState<{ itemId: string; itemName: string; initialId?: string } | null>(null);
  const [rawUnits, setRawUnits] = useState<RecipeRawUnitItem[]>(() => loadRecipeRawUnits());
  const [rawSearch, setRawSearch] = useState('');
  const [newRaw, setNewRaw] = useState({ name: '', unit: '1 pc', rate: '' });
  const [showAddRow, setShowAddRow] = useState(false);
  const [newRow, setNewRow] = useState({ name: '', unit: 'pack', rate: '' });

  const day = ledger[purchaseDate] || {};
  const supplierNames = useMemo(() => new Map(loadSuppliers().map((s) => [s.id, s.name])), [ledger, supplierPickerFor]);
  const totals = dayTotals(catalog, day);
  const sales = daySales(bills, purchaseDate);
  const monthPrefix = purchaseDate.slice(0, 7);
  const period = useMemo(() => periodTotals(ledger, catalog, monthPrefix), [ledger, catalog, monthPrefix]);
  const items = visiblePurchaseItems(catalog, day, search, onlyPurchased);
  const net = sales - totals.total;

  const updateEntry = (item: PurchaseCatalogItem, nextQty: number, nextRate?: number) => {
    if (!canChangeNowOn(purchaseDate, 'changing purchases')) return; // Phase 4e
    const r = applyEntryChange(ledger, catalog, purchaseDate, item, nextQty, nextRate);
    setLedger(r.ledger);
    savePurchaseLedger(r.ledger);
    if (r.catalog) {
      setCatalog(r.catalog);
      savePurchaseCatalog(r.catalog);
    }
  };

  const cyclePaidBy = (item: PurchaseCatalogItem) => {
    if (!canChangeNowOn(purchaseDate, 'changing purchases')) return;
    const entry = day[item.id];
    const next = nextPaidBy(entry?.paidBy);
    if (next === 'CREDIT') {
      setSupplierPickerFor({ itemId: item.id, itemName: item.name, initialId: entry?.supplierId ?? item.supplierId });
      return;
    }
    setPurchasePayment(purchaseDate, item.id, next);
    setLedger(loadPurchaseLedger());
  };

  const addRow = (e: FormEvent) => {
    e.preventDefault();
    if (!newRow.name.trim()) return;
    const rateNum = parseFloat(newRow.rate);
    const item: PurchaseCatalogItem = {
      id: 'p_custom_' + Date.now(),
      name: newRow.name.trim(),
      unitHint: newRow.unit.trim() || 'pack',
      defaultRate: !isNaN(rateNum) && rateNum >= 0 ? rateNum : 0,
    };
    const updated = [...catalog, item];
    setCatalog(updated);
    savePurchaseCatalog(updated);
    setNewRow({ name: '', unit: 'pack', rate: '' });
    setShowAddRow(false);
  };

  const addRaw = (e: FormEvent) => {
    e.preventDefault();
    if (!newRaw.name.trim()) return;
    const rateNum = parseFloat(newRaw.rate);
    const created: RecipeRawUnitItem = {
      id: 'ru_' + Date.now(),
      name: newRaw.name.trim(),
      unit: newRaw.unit.trim() || '1 pc',
      unitRate: !isNaN(rateNum) && rateNum >= 0 ? rateNum : 0,
    };
    const updated = [created, ...rawUnits];
    setRawUnits(updated);
    saveRecipeRawUnits(updated);
    setNewRaw({ name: '', unit: '1 pc', rate: '' });
  };

  const setRawRate = (ru: RecipeRawUnitItem, text: string) => {
    const updated = rawUnits.map((x) => (x.id === ru.id ? { ...x, unitRate: parseTyped(text) } : x));
    setRawUnits(updated);
    saveRecipeRawUnits(updated);
  };

  const removeRaw = (ru: RecipeRawUnitItem) => {
    if (!window.confirm(`Delete the rate for ${ru.name}? Recipes using it will cost ₹0 for this ingredient.`)) return;
    const updated = rawUnits.filter((x) => x.id !== ru.id);
    setRawUnits(updated);
    saveRecipeRawUnits(updated);
  };

  const tabs: { id: SubTab; label: string; icon: FC<{ className?: string }>; badge?: number; badgeTone?: 'danger' | 'neutral' }[] = [
    { id: 'DAILY', label: 'Daily', icon: CalendarDays },
    { id: 'RECIPE_RATES', label: 'Rates', icon: Calculator, badge: rawUnits.length, badgeTone: 'neutral' },
    { id: 'SUPPLIERS', label: 'Suppliers', icon: Truck },
    { id: 'STOCK', label: 'Stock', icon: Package, badge: lowStock || undefined, badgeTone: 'danger' },
  ];

  const rawShown = rawUnits.filter((r) => r.name.toLowerCase().includes(rawSearch.trim().toLowerCase()));

  return (
    <div className="space-y-4">
      {/* Day summary */}
      <Card padding="lg" className="space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-[13px] font-medium text-muted">Purchases · {totals.count} {totals.count === 1 ? 'item' : 'items'}</p>
            <p className="mt-1 text-[32px] font-bold leading-10 tracking-tight tabular-nums text-ink">{rupees(totals.total)}</p>
          </div>
          <Input
            type="date"
            aria-label="Purchase date"
            value={purchaseDate}
            max={getTodayStr()}
            onChange={(e) => e.target.value && setPurchaseDate(e.target.value)}
            wrapperClassName="w-full space-y-0 sm:w-[170px]"
            className="tabular-nums"
          />
        </div>
        <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {([
            ['Day sales', rupees(sales), 'text-ink'],
            ['Sales − purchases', `${net < 0 ? '−' : ''}${rupees(Math.abs(net))}`, net >= 0 ? 'text-success' : 'text-danger'],
            [`${monthLabel(monthPrefix)} total`, rupees(period.month), 'text-ink'],
            ['All-time total', rupees(period.allTime), 'text-ink'],
          ] as const).map(([label, value, tone]) => (
            <div key={label} className="rounded-control bg-surface-2 px-3 py-2">
              <dt className="text-[12px] text-muted">{label}</dt>
              <dd className={cn('text-sm font-semibold tabular-nums', tone)}>{value}</dd>
            </div>
          ))}
        </dl>
        <p className="text-[12px] text-muted">For reference: profit uses recipe cost, not purchases.</p>
      </Card>

      {/* Sub tabs */}
      <div className="grid grid-cols-4 gap-1 rounded-control border border-line bg-surface-2 p-1" role="tablist" aria-label="Purchase sections">
        {tabs.map(({ id, label, icon: Icon, badge, badgeTone }) => {
          const on = subTab === id;
          return (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={on}
              onClick={() => setSubTab(id)}
              className={cn(
                'relative flex min-h-[48px] flex-col items-center justify-center gap-0.5 rounded-[10px] px-1 text-[12px] font-semibold transition-colors sm:flex-row sm:gap-1.5 sm:text-[13px]',
                FOCUS_RING,
                on ? 'bg-surface text-ink shadow-sm' : 'text-muted hover:text-ink'
              )}
            >
              <Icon className={cn('h-4 w-4', on && 'text-brand')} />
              <span className="flex items-center gap-1">
                {label}
                {badge !== undefined && badge > 0 && (
                  <Badge size="sm" tone={badgeTone ?? 'neutral'} className="h-4 px-1.5 text-[10px]">
                    {badge}
                  </Badge>
                )}
              </span>
            </button>
          );
        })}
      </div>

      {subTab === 'STOCK' && <StockPanel onChanged={() => setStockTick((t) => t + 1)} />}

      {subTab === 'SUPPLIERS' && <SuppliersPanel />}

      {subTab === 'RECIPE_RATES' && (
        <div className="space-y-4">
          <p className="rounded-card border border-info/20 bg-info-soft px-4 py-3 text-[13px] text-ink">
            <strong className="font-semibold">Rate for 1 piece / 1 portion</strong> (e.g. Veg Patty ₹15, Burger Bun ₹10). Menu → Recipe cost picks these rates.
            Link an ingredient to stock so every sale takes it out of stock.
          </p>
          <Card padding="lg">
            <form onSubmit={addRaw} className="space-y-3">
              <h3 className="text-[15px] font-semibold text-ink">Add unit rate</h3>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-[1fr_120px_120px]">
                <Input
                  label="Ingredient"
                  required
                  value={newRaw.name}
                  onChange={(e) => setNewRaw({ ...newRaw, name: e.target.value })}
                  placeholder="e.g. Veg Patty"
                  wrapperClassName="col-span-2 sm:col-span-1"
                />
                <Input label="Unit" value={newRaw.unit} onChange={(e) => setNewRaw({ ...newRaw, unit: e.target.value })} placeholder="1 pc" />
                <Input
                  label="Rate"
                  required
                  numeric
                  type="number"
                  step="any"
                  min="0"
                  prefix="₹"
                  value={newRaw.rate}
                  onChange={(e) => setNewRaw({ ...newRaw, rate: e.target.value })}
                  placeholder="0"
                />
              </div>
              <Button type="submit" fullWidth leftIcon={<Plus className="h-4 w-4" />}>
                Save unit rate
              </Button>
            </form>
          </Card>
          <Input
            type="text"
            inputMode="search"
            aria-label="Search unit rates"
            placeholder="Search ingredients"
            prefix={<Search />}
            value={rawSearch}
            onChange={(e) => setRawSearch(e.target.value)}
            wrapperClassName="space-y-0"
          />
          <Card padding="none">
            {rawShown.length === 0 ? (
              <EmptyState icon={<Calculator />} title={rawUnits.length ? 'No ingredients match' : 'No unit rates yet'} description="Add the rate for one piece or portion above." />
            ) : (
              <ul className="divide-y divide-line">
                {rawShown.map((ru) => {
                  const linked = ru.stockItemId ? catalog.find((c) => c.id === ru.stockItemId) : undefined;
                  return (
                    <li key={ru.id} className="flex items-center gap-3 py-2.5 pl-4 pr-2">
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-semibold text-ink">{ru.name}</p>
                        <p className="text-[12px] text-muted">{ru.unit}</p>
                        {/* Phase 5: which purchase item this ingredient is taken from */}
                        <button
                          type="button"
                          onClick={() => setLinkFor(ru)}
                          className={cn('-ml-1 mt-0.5 inline-flex min-h-[32px] items-center gap-1 rounded-md px-1 text-[12px] font-semibold', FOCUS_RING, ru.stockItemId ? 'text-success' : 'text-brand-text')}
                        >
                          <Link2 className="h-3.5 w-3.5" />
                          {ru.stockItemId ? `Stock: ${linked?.name ?? '?'} × ${ru.stockQty}` : 'Link to stock'}
                        </button>
                      </div>
                      <input
                        type="number"
                        step="any"
                        min="0"
                        inputMode="decimal"
                        aria-label={`Rate for ${ru.name}`}
                        value={ru.unitRate}
                        onChange={(e) => setRawRate(ru, e.target.value)}
                        className={cn(inputClass({ numeric: true }), 'w-24 text-right font-semibold')}
                      />
                      <Button variant="ghost" size="icon" aria-label={`Delete ${ru.name}`} onClick={() => removeRaw(ru)}>
                        <Trash2 className="h-4 w-4 text-danger" />
                      </Button>
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>
        </div>
      )}

      {subTab === 'DAILY' && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <Input
              type="text"
              inputMode="search"
              aria-label="Search purchase items"
              placeholder="Search items"
              prefix={<Search />}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              wrapperClassName="min-w-[180px] flex-1 space-y-0"
            />
            <Chip selected={onlyPurchased} onClick={() => setOnlyPurchased(!onlyPurchased)}>
              Bought <span className="tabular-nums opacity-70">{totals.count}</span>
            </Chip>
            <Button variant="secondary" leftIcon={<Plus className="h-4 w-4" />} onClick={() => setShowAddRow(!showAddRow)} aria-expanded={showAddRow}>
              New item
            </Button>
          </div>

          {showAddRow && (
            <Card padding="lg">
              <form onSubmit={addRow} className="space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-[15px] font-semibold text-ink">New purchase item</h3>
                  <Button variant="ghost" size="icon" aria-label="Close" onClick={() => setShowAddRow(false)} className="-mr-2">
                    <X className="h-4 w-4" />
                  </Button>
                </div>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-[1fr_140px_140px]">
                  <Input
                    label="Item name"
                    required
                    value={newRow.name}
                    onChange={(e) => setNewRow({ ...newRow, name: e.target.value })}
                    placeholder="e.g. Paneer 1kg"
                    wrapperClassName="col-span-2 sm:col-span-1"
                  />
                  <Input label="Unit" value={newRow.unit} onChange={(e) => setNewRow({ ...newRow, unit: e.target.value })} placeholder="kg / pack" />
                  <Input
                    label="Usual price"
                    numeric
                    type="number"
                    step="any"
                    min="0"
                    prefix="₹"
                    value={newRow.rate}
                    onChange={(e) => setNewRow({ ...newRow, rate: e.target.value })}
                    placeholder="optional"
                  />
                </div>
                <Button type="submit" fullWidth leftIcon={<Plus className="h-4 w-4" />}>
                  Add item
                </Button>
              </form>
            </Card>
          )}

          <Card padding="none">
            <div className="grid grid-cols-[1fr_88px_72px] gap-2 border-b border-line bg-surface-2 px-4 py-2 text-[12px] font-semibold text-muted sm:grid-cols-[1fr_96px_80px_92px]">
              <span>Item</span>
              <span className="text-right">Rate ₹</span>
              <span className="text-right">Qty</span>
              <span className="hidden text-right sm:block">Total</span>
            </div>
            {items.length === 0 ? (
              <EmptyState icon={<ShoppingCart />} title="Nothing here" description={onlyPurchased ? 'Nothing bought on this day yet.' : 'No item matches your search.'} />
            ) : (
              <ul className="divide-y divide-line">
                {items.map((item) => {
                  const entry = day[item.id];
                  const qty = entry?.qty || 0;
                  const rate = rowRate(item, entry);
                  const total = rowTotal(item, entry);
                  const paidBy = entry?.paidBy ?? 'CASH';
                  const supplierName = entry?.supplierId ? supplierNames.get(entry.supplierId) : undefined;
                  return (
                    <li
                      key={item.id}
                      className={cn('grid grid-cols-[1fr_88px_72px] items-center gap-2 px-4 py-2.5 sm:grid-cols-[1fr_96px_80px_92px]', qty > 0 && 'bg-success-soft/60')}
                    >
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold text-ink">{item.name}</p>
                        <p className="flex flex-wrap items-center gap-x-2 text-[12px] text-muted">
                          <span>{item.unitHint}</span>
                          {total > 0 && <span className="font-semibold tabular-nums text-ink sm:hidden">= {rupees(total)}</span>}
                        </p>
                        {qty > 0 && (
                          // Phase 4d: how this row was paid (tap to change: Cash → UPI → Credit).
                          <button
                            type="button"
                            onClick={() => cyclePaidBy(item)}
                            aria-label={`Paid by ${paidBy.toLowerCase()}. Tap to change`}
                            className={cn('mt-1 inline-flex min-h-[32px] max-w-full items-center rounded-full', FOCUS_RING)}
                          >
                            <Badge tone={paidBy === 'CREDIT' ? 'danger' : paidBy === 'UPI' ? 'info' : 'success'} size="sm" className="max-w-full truncate">
                              {paidBy === 'CREDIT' ? `Credit · ${supplierName ?? 'choose supplier'}` : paidBy === 'UPI' ? 'Paid UPI' : 'Paid cash'}
                            </Badge>
                          </button>
                        )}
                      </div>
                      <input
                        type="number"
                        step="any"
                        min="0"
                        inputMode="decimal"
                        aria-label={`Rate for ${item.name}`}
                        value={rate === 0 && entry?.rate === undefined ? '' : rate}
                        placeholder="₹0"
                        onChange={(e) => updateEntry(item, qty, parseTyped(e.target.value))}
                        className={cn(inputClass({ numeric: true }), 'px-2 text-right')}
                      />
                      <input
                        type="number"
                        step="any"
                        min="0"
                        inputMode="decimal"
                        aria-label={`Quantity of ${item.name}`}
                        value={qty === 0 ? '' : qty}
                        placeholder="0"
                        onChange={(e) => updateEntry(item, parseTyped(e.target.value))}
                        className={cn(inputClass({ numeric: true }), 'px-2 text-right font-bold', qty > 0 && 'border-success bg-surface text-success')}
                      />
                      <span className="hidden text-right text-sm font-semibold tabular-nums text-ink sm:block">{total > 0 ? rupees(total) : '—'}</span>
                    </li>
                  );
                })}
              </ul>
            )}
            <div className="flex items-center justify-between gap-3 border-t border-line bg-surface-2 px-4 py-3">
              <Button variant="ghost" className="-ml-3 text-brand-text" leftIcon={<Plus className="h-4 w-4" />} onClick={() => setShowAddRow(true)}>
                New item
              </Button>
              <p className="text-right">
                <span className="mr-2 text-[13px] text-muted">Day total</span>
                <span className="text-[17px] font-bold tabular-nums text-ink">{rupees(totals.total)}</span>
              </p>
            </div>
          </Card>
        </div>
      )}

      {linkFor && (
        <LinkIngredientModal
          ru={linkFor}
          onClose={(changed) => {
            setLinkFor(null);
            if (changed) {
              setRawUnits(loadRecipeRawUnits());
              setStockTick((t) => t + 1);
            }
          }}
        />
      )}

      {supplierPickerFor && (
        <SupplierPicker
          itemName={supplierPickerFor.itemName}
          initialId={supplierPickerFor.initialId}
          onClose={(sid) => {
            if (sid && canChangeNowOn(purchaseDate, 'changing purchases')) {
              setPurchasePayment(purchaseDate, supplierPickerFor.itemId, 'CREDIT', sid);
              setLedger(loadPurchaseLedger());
              setCatalog(loadPurchaseCatalog());
            }
            setSupplierPickerFor(null);
          }}
        />
      )}
    </div>
  );
}
