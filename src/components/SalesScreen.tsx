import { deleteBillRecord } from '../data/storage';
import { ExpensesPanel } from './ExpensesPanel';
import { StockPanel, LinkIngredientModal, lowStockCount } from './StockPanel';
import { SuppliersPanel, SupplierPicker } from './SuppliersPanel';
import { loadSuppliers, setPurchasePayment } from '../suppliers/suppliers';
import { canChangeNowOn } from '../closing/guards';
import {
  loadPurchaseCatalog,
  savePurchaseCatalog,
  loadPurchaseLedger,
  savePurchaseLedger,
  PurchaseCatalogItem,
  DailyPurchaseLedger
} from '../utils/dailyPurchase';
import {
  loadRecipeRawUnits,
  saveRecipeRawUnits,
  RecipeRawUnitItem
} from '../utils/recipeCosting';
import { getTodayStr } from '../utils/customerKhata';
import React, { useMemo, useState } from 'react';
import { BillWithItems, ReceiptData } from '../types';
import { formatPrice } from '../utils/format';
import { Search, ReceiptText, BookUser, ShoppingCart, Wallet } from 'lucide-react';
import { cn } from '../ui';
import { FOCUS_RING } from '../ui/styles';
import { SalesOverview } from './SalesOverview';
import { KhataPanel } from './KhataPanel';

interface SalesScreenProps {
  bills: BillWithItems[];
  onSelectReceipt: (receipt: ReceiptData) => void;
}


type SalesTab = 'BILLS' | 'CUSTOMER_KHATA' | 'DAILY_PURCHASE' | 'EXPENSES';

const SALES_TABS: { id: SalesTab; label: string; icon: React.FC<{ className?: string }> }[] = [
  { id: 'BILLS', label: 'Sales', icon: ReceiptText },
  { id: 'CUSTOMER_KHATA', label: 'Khata', icon: BookUser },
  { id: 'DAILY_PURCHASE', label: 'Purchase', icon: ShoppingCart },
  { id: 'EXPENSES', label: 'Expenses', icon: Wallet },
];

export const SalesScreen: React.FC<SalesScreenProps> = ({ bills, onSelectReceipt }) => {
  const [salesMainTab, setSalesMainTab] = useState<SalesTab>('BILLS');
  const [purchaseDate, setPurchaseDate] = useState<string>(() => getTodayStr());
  const [purchaseCatalog, setPurchaseCatalog] = useState<PurchaseCatalogItem[]>(() => loadPurchaseCatalog());
  const [purchaseLedger, setPurchaseLedger] = useState<DailyPurchaseLedger>(() => loadPurchaseLedger());
  const [purchaseSearch, setPurchaseSearch] = useState<string>('');
  const [onlyPurchasedFilter, setOnlyPurchasedFilter] = useState<boolean>(false);
  const [purchaseSubTab, setPurchaseSubTab] = useState<'DAILY' | 'RECIPE_RATES' | 'SUPPLIERS' | 'STOCK'>('DAILY');
  // Phase 5: stock
  const [linkFor, setLinkFor] = useState<RecipeRawUnitItem | null>(null);
  const [stockTick, setStockTick] = useState(0);
  const lowStock = useMemo(() => (salesMainTab === 'DAILY_PURCHASE' ? lowStockCount() : 0), [salesMainTab, stockTick, purchaseLedger]);
  // Phase 4d: credit purchase → choose supplier
  const [supplierPickerFor, setSupplierPickerFor] = useState<{ itemId: string; itemName: string; initialId?: string } | null>(null);
  const [recipeRawUnits, setRecipeRawUnits] = useState<RecipeRawUnitItem[]>(() => loadRecipeRawUnits());
  const [rawUnitSearch, setRawUnitSearch] = useState('');
  const [newRawName, setNewRawName] = useState('');
  const [newRawUnit, setNewRawUnit] = useState('1 pc');
  const [newRawRate, setNewRawRate] = useState('');
  const [showAddPurchaseRow, setShowAddPurchaseRow] = useState<boolean>(false);
  const [newRowName, setNewRowName] = useState<string>('');
  const [newRowUnit, setNewRowUnit] = useState<string>('pack');
  const [newRowRate, setNewRowRate] = useState<string>('');

  // Phase 4c: bumped when expenses / closings change so the overview re-reads them.
  const [expenseTick, setExpenseTick] = useState(0);

  // Same refresh as the old tab buttons: re-read purchases when opened (Khata reloads itself).
  const openTab = (id: SalesTab) => {
    if (id === 'DAILY_PURCHASE') {
      setPurchaseCatalog(loadPurchaseCatalog());
      setPurchaseLedger(loadPurchaseLedger());
    }
    setSalesMainTab(id);
  };

  return (
    <div className="pos-content-scroll bg-canvas">
      <div className="mx-auto w-full max-w-4xl px-4 pt-4 sm:px-6 sm:pt-6">
      {/* Screen header + section tabs (Phase 6c) */}
      <div className="mb-4">
        <h2 className="text-[22px] font-bold leading-8 tracking-tight text-ink">Sales</h2>
        <p className="text-[13px] text-muted">Bills, cash closing, profit, khata, purchases and expenses</p>
      </div>
      <div
        role="tablist"
        aria-label="Sales sections"
        className="sticky top-0 z-10 -mx-4 mb-4 bg-canvas px-4 py-2 sm:-mx-6 sm:px-6"
      >
        <div className="grid grid-cols-4 gap-1 rounded-control border border-line bg-surface-2 p-1">
          {SALES_TABS.map(({ id, label, icon: Icon }) => {
            const on = salesMainTab === id;
            return (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={on}
                onClick={() => openTab(id)}
                className={cn(
                  'flex min-h-[48px] flex-col items-center justify-center gap-0.5 rounded-[10px] px-1 text-[12px] font-semibold transition-colors sm:flex-row sm:gap-1.5 sm:text-[13px]',
                  FOCUS_RING,
                  on ? 'bg-surface text-ink shadow-sm' : 'text-muted hover:text-ink'
                )}
              >
                <Icon className={cn('h-4 w-4', on && 'text-brand')} />
                {label}
              </button>
            );
          })}
        </div>
      </div>

        {salesMainTab === 'CUSTOMER_KHATA' && <KhataPanel />}

        {salesMainTab === 'DAILY_PURCHASE' && (() => {
          const dayMap = purchaseLedger[purchaseDate] || {};
          const supplierNames = new Map(loadSuppliers().map((sup) => [sup.id, sup.name]));

          const updateEntry = (item: PurchaseCatalogItem, nextQty: number, nextRate?: number) => {
            if (!canChangeNowOn(purchaseDate, 'changing purchases')) return; // Phase 4e
            const cleanQty = Math.max(0, Number.isFinite(nextQty) ? nextQty : 0);
            const currentRate = nextRate !== undefined
              ? (Number.isFinite(nextRate) ? Math.max(0, nextRate) : 0)
              : (dayMap[item.id]?.rate !== undefined ? dayMap[item.id].rate : item.defaultRate);

            const updatedDay = { ...dayMap };
            if (cleanQty === 0 && nextRate === undefined) {
              delete updatedDay[item.id];
            } else {
              // Keep how the row was paid and its supplier (Phase 4d).
              updatedDay[item.id] = { ...dayMap[item.id], itemId: item.id, qty: cleanQty, rate: currentRate };
            }

            const updatedLedger = { ...purchaseLedger, [purchaseDate]: updatedDay };
            setPurchaseLedger(updatedLedger);
            savePurchaseLedger(updatedLedger);

            if (nextRate !== undefined && nextRate >= 0) {
              const updatedCat = purchaseCatalog.map((c) =>
                c.id === item.id ? { ...c, defaultRate: nextRate } : c
              );
              setPurchaseCatalog(updatedCat);
              savePurchaseCatalog(updatedCat);
            }
          };

          const totalDayPurchase = purchaseCatalog.reduce((sum, item) => {
            const entry = dayMap[item.id];
            if (!entry || entry.qty <= 0) return sum;
            const rate = entry.rate !== undefined ? entry.rate : item.defaultRate;
            return sum + entry.qty * rate;
          }, 0);

          const purchasedCount = purchaseCatalog.filter((item) => (dayMap[item.id]?.qty || 0) > 0).length;

          const daySalesTotal = bills
            .filter((b) => {
              const d = new Date(b.timestamp);
              const ds = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
              return ds === purchaseDate;
            })
            .reduce((acc, b) => acc + b.totalAmount, 0);

          const selectedMonthPrefix = purchaseDate.slice(0, 7); // YYYY-MM
          const monthLabel = (() => {
            const [y, m] = selectedMonthPrefix.split("-");
            const names = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
            return `${names[Math.max(0, (parseInt(m, 10) || 1) - 1)]} ${y}`;
          })();

          let monthPurchaseTotal = 0;
          let allTimePurchaseTotal = 0;
          Object.entries(purchaseLedger).forEach(([dateKey, entriesMap]) => {
            if (!entriesMap || typeof entriesMap !== "object") return;
            const dateSum = Object.entries(entriesMap).reduce((s, [itemId, entry]) => {
              if (!entry || !entry.qty) return s;
              const catItem = purchaseCatalog.find((c) => c.id === itemId);
              const rate = entry.rate !== undefined ? entry.rate : (catItem?.defaultRate || 0);
              return s + entry.qty * rate;
            }, 0);
            allTimePurchaseTotal += dateSum;
            if (dateKey.startsWith(selectedMonthPrefix)) {
              monthPurchaseTotal += dateSum;
            }
          });

          const visibleItems = purchaseCatalog.filter((item) => {
            const matchesSearch = !purchaseSearch.trim() || item.name.toLowerCase().includes(purchaseSearch.trim().toLowerCase());
            const matchesOnly = !onlyPurchasedFilter || (dayMap[item.id]?.qty || 0) > 0;
            return matchesSearch && matchesOnly;
          });

          return (
            <div className="space-y-3 mt-3">
              {/* Top Date + Total Kharcha Summary Card */}
              <div className="bg-white rounded-2xl border border-[#E2E4E8] p-4 shadow-xs space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <span className="text-[11px] font-semibold text-[#6B6B75] block">Purchase Date</span>
                    <input
                      type="date"
                      value={purchaseDate}
                      onChange={(e) => e.target.value && setPurchaseDate(e.target.value)}
                      className="mt-1 px-2.5 py-1.5 bg-[#F8F9FA] border border-[#E2E4E8] rounded-xl text-xs font-bold text-[#1E1E24]"
                    />
                  </div>

                  <div className="text-right">
                    <span className="text-[11px] font-semibold text-[#6B6B75] block">
                      Total Purchase ({purchasedCount} items)
                    </span>
                    <span className="text-2xl font-extrabold text-[#FF6B35]">
                      ₹{formatPrice(totalDayPurchase)}
                    </span>
                  </div>
                </div>

                <div className="flex items-center justify-between pt-2.5 border-t border-[#E2E4E8]/70 text-xs">
                  <span className="text-[#6B6B75]">
                    Day Sales: <strong className="text-[#1E1E24]">₹{formatPrice(daySalesTotal)}</strong>
                  </span>
                  <span className={daySalesTotal - totalDayPurchase >= 0 ? 'text-emerald-600 font-bold' : 'text-red-600 font-bold'}>
                    Net: ₹{formatPrice(daySalesTotal - totalDayPurchase)}
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-2 pt-2.5 border-t border-[#E2E4E8]/70">
                  <div className="bg-[#F8F9FA] rounded-xl px-3 py-2 border border-[#E2E4E8]/80">
                    <span className="text-[10px] font-semibold text-[#6B6B75] block">
                      {monthLabel} Total Purchase
                    </span>
                    <span className="text-sm font-extrabold text-[#1E1E24]">
                      ₹{formatPrice(monthPurchaseTotal)}
                    </span>
                  </div>
                  <div className="bg-[#FFF5F0] rounded-xl px-3 py-2 border border-[#FF6B35]/20">
                    <span className="text-[10px] font-semibold text-[#6B6B75] block">
                      All-Time Total Purchase
                    </span>
                    <span className="text-sm font-extrabold text-[#FF6B35]">
                      ₹{formatPrice(allTimePurchaseTotal)}
                    </span>
                  </div>
                </div>
              </div>

              {/* Purchase Sub-Folder Switcher: Daily Purchase vs Recipe Single Unit Rates */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 bg-white p-1.5 rounded-2xl border border-[#E2E4E8] shadow-2xs">
                <button
                  type="button"
                  onClick={() => setPurchaseSubTab('DAILY')}
                  className={`py-2 px-3 rounded-xl text-xs font-bold transition-all ${
                    purchaseSubTab === 'DAILY'
                      ? 'bg-[#1E1E24] text-white shadow-xs'
                      : 'text-[#6B6B75] hover:text-[#1E1E24]'
                  }`}
                >
                  Daily Purchase Ledger
                </button>
                <button
                  type="button"
                  onClick={() => setPurchaseSubTab('RECIPE_RATES')}
                  className={`py-2 px-3 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-1.5 ${
                    purchaseSubTab === 'RECIPE_RATES'
                      ? 'bg-[#FF6B35] text-white shadow-xs'
                      : 'text-[#6B6B75] hover:text-[#1E1E24]'
                  }`}
                >
                  <span>Recipe Unit Rates</span>
                  <span className={`text-[10px] px-1.5 py-0.2 rounded-full ${purchaseSubTab === 'RECIPE_RATES' ? 'bg-white/20 text-white' : 'bg-[#F8F9FA] text-[#1E1E24]'}`}>
                    {recipeRawUnits.length}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setPurchaseSubTab('SUPPLIERS')}
                  className={`py-2 px-3 rounded-xl text-xs font-bold transition-all ${
                    purchaseSubTab === 'SUPPLIERS'
                      ? 'bg-emerald-600 text-white shadow-xs'
                      : 'text-[#6B6B75] hover:text-[#1E1E24]'
                  }`}
                >
                  Suppliers
                </button>
                <button
                  type="button"
                  onClick={() => setPurchaseSubTab('STOCK')}
                  className={`py-2 px-3 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-1.5 ${
                    purchaseSubTab === 'STOCK'
                      ? 'bg-[#FF6B35] text-white shadow-xs'
                      : 'text-[#6B6B75] hover:text-[#1E1E24]'
                  }`}
                >
                  <span>Stock</span>
                  {lowStock > 0 && (
                    <span className="text-[10px] px-1.5 rounded-full bg-red-600 text-white">{lowStock}</span>
                  )}
                </button>
              </div>

              {purchaseSubTab === 'STOCK' ? (
                <StockPanel onChanged={() => setStockTick((t) => t + 1)} />
              ) : purchaseSubTab === 'SUPPLIERS' ? (
                <SuppliersPanel />
              ) : purchaseSubTab === 'RECIPE_RATES' ? (
                <div className="space-y-3">
                  <div className="bg-amber-50/80 border border-amber-200 rounded-2xl p-3 text-xs text-amber-900">
                    <div className="font-bold">Single Raw Material Rates (For Recipe Cost Calculator)</div>
                    <p className="text-[11px] text-amber-800 mt-0.5">
                      Yahan 1 piece / 1 portion ka rate dalein (jaise Veg Patty ₹15, Burger Bun ₹10). Menu tab ke <strong>+ Recipe Cost</strong> mein yahi single rates automatically select honge!
                    </p>
                  </div>

                  {/* Add New Single Raw Material Form */}
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (!newRawName.trim()) return;
                      const rateNum = parseFloat(newRawRate);
                      const created: RecipeRawUnitItem = {
                        id: 'ru_' + Date.now(),
                        name: newRawName.trim(),
                        unit: newRawUnit.trim() || '1 pc',
                        unitRate: !isNaN(rateNum) && rateNum >= 0 ? rateNum : 0
                      };
                      const updated = [created, ...recipeRawUnits];
                      setRecipeRawUnits(updated);
                      saveRecipeRawUnits(updated);
                      setNewRawName('');
                      setNewRawUnit('1 pc');
                      setNewRawRate('');
                    }}
                    className="bg-white rounded-2xl border border-[#E2E4E8] p-3 shadow-xs space-y-2"
                  >
                    <div className="text-xs font-bold text-[#1E1E24]">+ Add Single Raw Material Rate</div>
                    <div className="grid grid-cols-12 gap-1.5">
                      <input
                        type="text"
                        required
                        value={newRawName}
                        onChange={(e) => setNewRawName(e.target.value)}
                        placeholder="Name (e.g. Veg Patty)"
                        className="col-span-5 px-2.5 py-2 bg-[#F8F9FA] border border-[#E2E4E8] rounded-xl text-xs font-bold text-[#1E1E24]"
                      />
                      <input
                        type="text"
                        value={newRawUnit}
                        onChange={(e) => setNewRawUnit(e.target.value)}
                        placeholder="Unit (1 pc)"
                        className="col-span-4 px-2.5 py-2 bg-[#F8F9FA] border border-[#E2E4E8] rounded-xl text-xs text-[#1E1E24]"
                      />
                      <input
                        type="number"
                        step="any"
                        required
                        value={newRawRate}
                        onChange={(e) => setNewRawRate(e.target.value)}
                        placeholder="₹ Rate"
                        className="col-span-3 px-2 py-2 bg-[#F8F9FA] border border-[#E2E4E8] rounded-xl text-xs font-bold text-center text-[#1E1E24]"
                      />
                    </div>
                    <button
                      type="submit"
                      className="w-full py-2 rounded-xl bg-[#1E1E24] text-white text-xs font-bold hover:bg-black"
                    >
                      Save Single Raw Rate
                    </button>
                  </form>

                  {/* Search single raw items */}
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-[#6B6B75] absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={rawUnitSearch}
                      onChange={(e) => setRawUnitSearch(e.target.value)}
                      placeholder="Search single raw material..."
                      className="w-full pl-8 pr-3 py-2 bg-white border border-[#E2E4E8] rounded-xl text-xs text-[#1E1E24]"
                    />
                  </div>

                  {/* Single Raw Material List */}
                  <div className="bg-white rounded-2xl border border-[#E2E4E8] overflow-hidden shadow-xs">
                    <div className="grid grid-cols-12 gap-1 px-3 py-2 bg-[#F8F9FA] border-b border-[#E2E4E8] text-[10px] font-bold uppercase text-[#6B6B75]">
                      <div className="col-span-6">Raw Material</div>
                      <div className="col-span-4 text-center">Single Rate (₹)</div>
                      <div className="col-span-2 text-right">Action</div>
                    </div>

                    <div className="divide-y divide-[#E2E4E8]/70">
                      {recipeRawUnits
                        .filter((r) =>
                          r.name.toLowerCase().includes(rawUnitSearch.trim().toLowerCase())
                        )
                        .map((ru) => (
                          <div
                            key={ru.id}
                            className="grid grid-cols-12 gap-1.5 items-center px-3 py-2.5 text-xs"
                          >
                            <div className="col-span-6 pr-1">
                              <div className="font-bold text-[#1E1E24] leading-snug">{ru.name}</div>
                              <div className="text-[10px] text-[#6B6B75]">{ru.unit}</div>
                              {/* Phase 5: which purchase item this ingredient is taken from */}
                              <button
                                type="button"
                                onClick={() => setLinkFor(ru)}
                                className={`mt-0.5 text-[10px] font-bold ${ru.stockItemId ? 'text-emerald-700' : 'text-[#FF6B35]'}`}
                              >
                                {ru.stockItemId
                                  ? `Stock: ${purchaseCatalog.find((c) => c.id === ru.stockItemId)?.name ?? '?'} × ${ru.stockQty}`
                                  : 'Link to stock'}
                              </button>
                            </div>

                            <div className="col-span-4">
                              <input
                                type="number"
                                step="any"
                                min="0"
                                value={ru.unitRate}
                                onChange={(e) => {
                                  const val = e.target.value === '' ? 0 : parseFloat(e.target.value);
                                  const updated = recipeRawUnits.map((x) =>
                                    x.id === ru.id ? { ...x, unitRate: isNaN(val) ? 0 : val } : x
                                  );
                                  setRecipeRawUnits(updated);
                                  saveRecipeRawUnits(updated);
                                }}
                                className="w-full px-2 py-1.5 text-center bg-[#F8F9FA] border border-[#E2E4E8] rounded-lg text-xs font-bold text-[#1E1E24]"
                              />
                            </div>

                            <div className="col-span-2 text-right">
                              <button
                                type="button"
                                onClick={() => {
                                  const updated = recipeRawUnits.filter((x) => x.id !== ru.id);
                                  setRecipeRawUnits(updated);
                                  saveRecipeRawUnits(updated);
                                }}
                                className="text-[11px] font-bold text-red-500 hover:text-red-700 px-1.5 py-1"
                              >
                                Delete
                              </button>
                            </div>
                          </div>
                        ))}
                    </div>
                  </div>
                </div>
              ) : (
                <>
              {/* Search, Filter & Add New Row Controls */}
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative flex-1 min-w-[160px]">
                  <Search className="w-3.5 h-3.5 text-[#6B6B75] absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={purchaseSearch}
                    onChange={(e) => setPurchaseSearch(e.target.value)}
                    placeholder="Search raw item..."
                    className="w-full pl-8 pr-3 py-2 bg-white border border-[#E2E4E8] rounded-xl text-xs text-[#1E1E24]"
                  />
                </div>

                <button
                  type="button"
                  onClick={() => setOnlyPurchasedFilter(!onlyPurchasedFilter)}
                  className={`px-3 py-2 rounded-xl text-xs font-bold border transition-all ${
                    onlyPurchasedFilter
                      ? 'bg-emerald-600 text-white border-emerald-600'
                      : 'bg-white text-[#1E1E24] border-[#E2E4E8]'
                  }`}
                >
                  {onlyPurchasedFilter ? `✓ Purchased (${purchasedCount})` : 'Only Purchased'}
                </button>

                <button
                  type="button"
                  onClick={() => setShowAddPurchaseRow(!showAddPurchaseRow)}
                  className="px-3 py-2 rounded-xl bg-[#1E1E24] text-white text-xs font-bold"
                >
                  + Add Row
                </button>
              </div>

              {/* Add New Item Row Form */}
              {showAddPurchaseRow && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!newRowName.trim()) return;
                    const rateNum = parseFloat(newRowRate);
                    const newItem: PurchaseCatalogItem = {
                      id: 'p_custom_' + Date.now(),
                      name: newRowName.trim(),
                      unitHint: newRowUnit.trim() || 'pack',
                      defaultRate: !isNaN(rateNum) && rateNum >= 0 ? rateNum : 0
                    };
                    const updated = [...purchaseCatalog, newItem];
                    setPurchaseCatalog(updated);
                    savePurchaseCatalog(updated);
                    setNewRowName('');
                    setNewRowUnit('pack');
                    setNewRowRate('');
                    setShowAddPurchaseRow(false);
                  }}
                  className="bg-white rounded-2xl border border-[#E2E4E8] p-3.5 shadow-xs space-y-2.5"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-[#1E1E24]">+ Add New Purchase Item Row</span>
                    <button type="button" onClick={() => setShowAddPurchaseRow(false)} className="text-xs text-[#6B6B75]">✕</button>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <input
                      type="text"
                      required
                      value={newRowName}
                      onChange={(e) => setNewRowName(e.target.value)}
                      placeholder="Item name (e.g. Paneer 1kg)"
                      className="px-3 py-2 bg-[#F8F9FA] border border-[#E2E4E8] rounded-xl text-xs font-bold text-[#1E1E24]"
                    />
                    <input
                      type="text"
                      value={newRowUnit}
                      onChange={(e) => setNewRowUnit(e.target.value)}
                      placeholder="Unit (e.g. kg / pack)"
                      className="px-3 py-2 bg-[#F8F9FA] border border-[#E2E4E8] rounded-xl text-xs text-[#1E1E24]"
                    />
                    <input
                      type="number"
                      step="any"
                      value={newRowRate}
                      onChange={(e) => setNewRowRate(e.target.value)}
                      placeholder="Price ₹ (optional)"
                      className="px-3 py-2 bg-[#F8F9FA] border border-[#E2E4E8] rounded-xl text-xs font-bold text-[#1E1E24]"
                    />
                  </div>
                  <button type="submit" className="w-full py-2 rounded-xl bg-emerald-600 text-white text-xs font-bold">
                    Save New Item Row
                  </button>
                </form>
              )}

              {/* Purchase Items Table / Sheet */}
              <div className="bg-white rounded-2xl border border-[#E2E4E8] overflow-hidden shadow-xs">
                <div className="grid grid-cols-12 gap-1 px-3 py-2 bg-[#F8F9FA] border-b border-[#E2E4E8] text-[10px] font-bold uppercase text-[#6B6B75]">
                  <div className="col-span-5">Item</div>
                  <div className="col-span-3 text-center">Rate (₹)</div>
                  <div className="col-span-2 text-center">Qty</div>
                  <div className="col-span-2 text-right">Total</div>
                </div>

                <div className="divide-y divide-[#E2E4E8]/70">
                  {visibleItems.map((item) => {
                    const entry = dayMap[item.id];
                    const qty = entry?.qty || 0;
                    const rate = entry?.rate !== undefined ? entry.rate : item.defaultRate;
                    const rowTotal = qty * rate;

                    return (
                      <div
                        key={item.id}
                        className={`grid grid-cols-12 gap-1.5 items-center px-3 py-2.5 text-xs ${
                          qty > 0 ? 'bg-emerald-500/10' : ''
                        }`}
                      >
                        <div className="col-span-5 pr-1">
                          <div className="font-bold text-[#1E1E24] leading-snug">{item.name}</div>
                          <div className="text-[10px] text-[#6B6B75]">{item.unitHint}</div>
                          {qty > 0 && (() => {
                            // Phase 4d: how this row was paid (tap to change: Cash → UPI → Credit).
                            const paidBy = entry?.paidBy ?? 'CASH';
                            const supplierName = entry?.supplierId ? supplierNames.get(entry.supplierId) : undefined;
                            return (
                              <button
                                type="button"
                                onClick={() => {
                                  if (!canChangeNowOn(purchaseDate, 'changing purchases')) return;
                                  if (paidBy === 'CASH') setPurchasePayment(purchaseDate, item.id, 'UPI');
                                  else if (paidBy === 'UPI') {
                                    setSupplierPickerFor({ itemId: item.id, itemName: item.name, initialId: entry?.supplierId ?? item.supplierId });
                                    return;
                                  } else setPurchasePayment(purchaseDate, item.id, 'CASH');
                                  setPurchaseLedger(loadPurchaseLedger());
                                }}
                                className={`mt-1 text-[10px] font-bold px-1.5 py-0.5 rounded max-w-full truncate ${
                                  paidBy === 'CREDIT' ? 'bg-red-100 text-red-800' : paidBy === 'UPI' ? 'bg-blue-100 text-blue-800' : 'bg-emerald-100 text-emerald-800'
                                }`}
                              >
                                {paidBy === 'CREDIT' ? `Credit · ${supplierName ?? 'choose supplier'}` : paidBy === 'UPI' ? 'Paid UPI' : 'Paid Cash'}
                              </button>
                            );
                          })()}
                        </div>

                        <div className="col-span-3">
                          <input
                            type="number"
                            step="any"
                            min="0"
                            value={rate === 0 && entry?.rate === undefined ? '' : rate}
                            placeholder="₹0"
                            onChange={(e) => {
                              const val = e.target.value === '' ? 0 : parseFloat(e.target.value);
                              updateEntry(item, qty, isNaN(val) ? 0 : val);
                            }}
                            className="w-full px-1.5 py-1.5 text-center bg-[#F8F9FA] border border-[#E2E4E8] rounded-lg text-xs font-bold text-[#1E1E24]"
                          />
                        </div>

                        <div className="col-span-2">
                          <input
                            type="number"
                            step="any"
                            min="0"
                            value={qty === 0 ? '' : qty}
                            placeholder="0"
                            onChange={(e) => {
                              const val = e.target.value === '' ? 0 : parseFloat(e.target.value);
                              updateEntry(item, isNaN(val) ? 0 : val);
                            }}
                            className={`w-full px-1 py-1.5 text-center border rounded-lg text-xs font-extrabold ${
                              qty > 0
                                ? 'bg-emerald-600 text-white border-emerald-600'
                                : 'bg-[#F8F9FA] text-[#1E1E24] border-[#E2E4E8]'
                            }`}
                          />
                        </div>

                        <div className="col-span-2 text-right font-extrabold text-[#1E1E24]">
                          {rowTotal > 0 ? `₹${formatPrice(rowTotal)}` : '—'}
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Bottom Grand Total Footer */}
                <div className="px-4 py-3 bg-[#F8F9FA] border-t border-[#E2E4E8] flex items-center justify-between">
                  <button
                    type="button"
                    onClick={() => setShowAddPurchaseRow(true)}
                    className="text-xs font-bold text-[#FF6B35]"
                  >
                    + Add New Item Row
                  </button>
                  <div className="text-right">
                    <span className="text-[11px] text-[#6B6B75] mr-2">Day Total:</span>
                    <span className="text-base font-extrabold text-[#1E1E24]">₹{formatPrice(totalDayPurchase)}</span>
                  </div>
                </div>
              </div>
                </>
              )}
            </div>
          );
        })()}



      {linkFor && (
        <LinkIngredientModal
          ru={linkFor}
          onClose={(changed) => {
            setLinkFor(null);
            if (changed) {
              setRecipeRawUnits(loadRecipeRawUnits());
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
              setPurchaseLedger(loadPurchaseLedger());
              setPurchaseCatalog(loadPurchaseCatalog());
            }
            setSupplierPickerFor(null);
          }}
        />
      )}

      {salesMainTab === 'EXPENSES' && (
        <div className="mb-5">
          <ExpensesPanel onChanged={() => setExpenseTick((t) => t + 1)} />
        </div>
      )}

      {salesMainTab === 'BILLS' && (
        <SalesOverview
          bills={bills}
          purchaseLedger={purchaseLedger}
          refreshKey={expenseTick}
          onSelectReceipt={onSelectReceipt}
          onOpenExpenses={() => setSalesMainTab('EXPENSES')}
          onChanged={() => setExpenseTick((t) => t + 1)}
        />
      )}
      </div>
    </div>
  );
};
