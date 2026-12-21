import { deleteBillRecord } from '../data/storage';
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
  RecipeRawUnitItem,
  loadItemRecipes,
  calculateRecipeCost
} from '../utils/recipeCosting';
import { loadStaffKhata } from '../utils/staffKhata';
import {
  loadCustomerKhata,
  addCustomerKhataTx,
  deleteCustomerKhataTx,
  clearCustomerAccount,
  getTodayStr,
  CustomerKhataTx
} from '../utils/customerKhata';
import React, { useMemo, useState } from 'react';
import { BillWithItems, ReceiptData, PaymentMode } from '../types';
import { formatPrice, formatTime } from '../utils/format';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
  Cell
} from 'recharts';
import {
  DollarSign,
  FileText,
  ArrowRight,
  Wallet,
  CreditCard,
  Printer,
  TrendingUp,
  Award,
  Calendar,
  Filter,
  RotateCcw,
  Search,
  User
} from 'lucide-react';

interface SalesScreenProps {
  bills: BillWithItems[];
  onSelectReceipt: (receipt: ReceiptData) => void;
}

interface DayData {
  date: Date;
  dateKey: string;
  dayName: string;
  dayLabel: string;
  dateFormatted: string;
  fullDate: string;
  isToday: boolean;
  isFuture: boolean;
  revenue: number;
  billsCount: number;
  cashAmount: number;
  upiAmount: number;
  avgBill: number;
}

export const SalesScreen: React.FC<SalesScreenProps> = ({ bills, onSelectReceipt }) => {
  // Selected day filter: null means "All This Week" or specific dateKey (e.g., '2026-09-13')
  type DateRangeFilter = 'today' | 'week' | 'month' | 'all';
  const [dateFilter, setDateFilter] = useState<DateRangeFilter>('week');
  const [selectedDayKey, setSelectedDayKey] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [paymentFilter, setPaymentFilter] = useState<'ALL' | PaymentMode>('ALL');
  const [salesMainTab, setSalesMainTab] = useState<'BILLS' | 'CUSTOMER_KHATA' | 'DAILY_PURCHASE'>('BILLS');
  const [purchaseDate, setPurchaseDate] = useState<string>(() => getTodayStr());
  const [purchaseCatalog, setPurchaseCatalog] = useState<PurchaseCatalogItem[]>(() => loadPurchaseCatalog());
  const [purchaseLedger, setPurchaseLedger] = useState<DailyPurchaseLedger>(() => loadPurchaseLedger());
  const [purchaseSearch, setPurchaseSearch] = useState<string>('');
  const [onlyPurchasedFilter, setOnlyPurchasedFilter] = useState<boolean>(false);
  const [purchaseSubTab, setPurchaseSubTab] = useState<'DAILY' | 'RECIPE_RATES'>('DAILY');
  const [recipeRawUnits, setRecipeRawUnits] = useState<RecipeRawUnitItem[]>(() => loadRecipeRawUnits());
  const [rawUnitSearch, setRawUnitSearch] = useState('');
  const [newRawName, setNewRawName] = useState('');
  const [newRawUnit, setNewRawUnit] = useState('1 pc');
  const [newRawRate, setNewRawRate] = useState('');
  const [showAddPurchaseRow, setShowAddPurchaseRow] = useState<boolean>(false);
  const [newRowName, setNewRowName] = useState<string>('');
  const [newRowUnit, setNewRowUnit] = useState<string>('pack');
  const [newRowRate, setNewRowRate] = useState<string>('');
  const [custTxs, setCustTxs] = useState<CustomerKhataTx[]>(() => loadCustomerKhata());
  const [khataSearch, setKhataSearch] = useState<string>('');
  const [expandedCustKey, setExpandedCustKey] = useState<string | null>(null);
  const [showCustModal, setShowCustModal] = useState<boolean>(false);
  const [modalTxType, setModalTxType] = useState<'UDHAAR' | 'PAYMENT'>('PAYMENT');
  const [modalCustName, setModalCustName] = useState<string>('');
  const [modalCustPhone, setModalCustPhone] = useState<string>('');
  const [modalAmount, setModalAmount] = useState<string>('');
  const [modalNote, setModalNote] = useState<string>('');
  const [modalDate, setModalDate] = useState<string>(() => getTodayStr());
  const [modalPayMode, setModalPayMode] = useState<"CASH" | "UPI">("CASH");

  // Helper to get local date key "YYYY-MM-DD"
  const getDateKey = (timestamp: number | Date) => {
    const d = new Date(timestamp);
    const year = d.getFullYear();
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  };

  const todayKey = useMemo(() => getDateKey(Date.now()), []);

  // Compute 7 days of the current week (Monday to Sunday)
  const currentWeekDays = useMemo<DayData[]>(() => {
    const now = new Date();
    const currentDayOfWeek = now.getDay(); // 0 is Sun, 1 is Mon...
    // In Monday-start: 1 -> 0 offset, 2 -> 1 offset, ..., 0 (Sun) -> 6 offset
    const mondayOffset = currentDayOfWeek === 0 ? -6 : 1 - currentDayOfWeek;

    const monday = new Date(now);
    monday.setDate(now.getDate() + mondayOffset);
    monday.setHours(0, 0, 0, 0);

    const dayNames = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

    // Map bills to date keys
    const billsByDateKey = new Map<string, BillWithItems[]>();
    for (const b of bills) {
      const k = getDateKey(b.bill.timestamp);
      const list = billsByDateKey.get(k) || [];
      list.push(b);
      billsByDateKey.set(k, list);
    }

    const days: DayData[] = [];
    for (let i = 0; i < 7; i++) {
      const d = new Date(monday);
      d.setDate(monday.getDate() + i);
      const k = getDateKey(d);
      const isToday = k === todayKey;
      const isFuture = d.getTime() > now.getTime() && !isToday;

      const dayBills = billsByDateKey.get(k) || [];
      const revenue = dayBills.reduce((acc, curr) => acc + curr.bill.totalAmount, 0);
      const billsCount = dayBills.length;
      const cashAmount = dayBills
        .filter((curr) => curr.bill.paymentMode === 'CASH')
        .reduce((acc, curr) => acc + curr.bill.totalAmount, 0);
      const upiAmount = dayBills
        .filter((curr) => curr.bill.paymentMode === 'UPI')
        .reduce((acc, curr) => acc + curr.bill.totalAmount, 0);
      const avgBill = billsCount > 0 ? revenue / billsCount : 0;

      days.push({
        date: d,
        dateKey: k,
        dayName: dayNames[i],
        dayLabel: `${dayNames[i]} ${d.getDate()}`,
        dateFormatted: d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }),
        fullDate: d.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }),
        isToday,
        isFuture,
        revenue,
        billsCount,
        cashAmount,
        upiAmount,
        avgBill
      });
    }

    return days;
  }, [bills, todayKey]);

  // Weekly aggregate metrics
  const weekStats = useMemo(() => {
    const totalRevenue = currentWeekDays.reduce((acc, d) => acc + d.revenue, 0);
    const totalBills = currentWeekDays.reduce((acc, d) => acc + d.billsCount, 0);
    const daysWithSales = currentWeekDays.filter((d) => d.revenue > 0);
    const avgDailyRevenue = daysWithSales.length > 0 ? totalRevenue / daysWithSales.length : 0;

    // Peak day
    let peakDay: DayData | null = null;
    for (const d of currentWeekDays) {
      if (!peakDay || d.revenue > peakDay.revenue) {
        if (d.revenue > 0) peakDay = d;
      }
    }

    return {
      totalRevenue,
      totalBills,
      avgDailyRevenue,
      peakDay,
      dateRangeStr: `${currentWeekDays[0]?.dateFormatted} - ${currentWeekDays[6]?.dateFormatted}`
    };
  }, [currentWeekDays]);

  // Filter bills list based on dateFilter and optional selectedDayKey
  const displayedBills = useMemo(() => {
    if (selectedDayKey) {
      return bills.filter((b) => getDateKey(b.bill.timestamp) === selectedDayKey);
    }

    const now = new Date();
    const todayStr = getDateKey(now.getTime());

    if (dateFilter === 'today') {
      return bills.filter((b) => getDateKey(b.bill.timestamp) === todayStr);
    }

    if (dateFilter === 'week') {
      const weekKeys = new Set(currentWeekDays.map((d) => d.dateKey));
      return bills.filter((b) => weekKeys.has(getDateKey(b.bill.timestamp)));
    }

    if (dateFilter === 'month') {
      const currentYear = now.getFullYear();
      const currentMonth = now.getMonth();
      return bills.filter((b) => {
        const d = new Date(b.bill.timestamp);
        return d.getFullYear() === currentYear && d.getMonth() === currentMonth;
      });
    }

    // 'all' - All Historical Bills preserved
    return bills;
  }, [bills, selectedDayKey, currentWeekDays, dateFilter]);

  const filteredLedgerBills = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return displayedBills.filter((item) => {
      const b = item.bill || (item as any);
      if (paymentFilter !== 'ALL' && b.paymentMode !== paymentFilter) return false;
      if (!q) return true;
      const cust = (b.customerName || "").toLowerCase();
      const billNo = (b.billNumber || "").toLowerCase();
      const staff = (b.staffName || "").toLowerCase();
      const itemsMatch = Array.isArray(item.items) && item.items.some((i: any) => String(i.itemName || i.name || "").toLowerCase().includes(q));
      return cust.includes(q) || billNo.includes(q) || staff.includes(q) || itemsMatch;
    });
  }, [displayedBills, paymentFilter, searchQuery]);

  // Selected scope metrics
  const scopeMetrics = useMemo(() => {
    const total = displayedBills.reduce((acc, item) => acc + item.bill.totalAmount, 0);
    const cash = displayedBills
      .filter((item) => item.bill.paymentMode === 'CASH')
      .reduce((acc, item) => acc + item.bill.totalAmount, 0);
    const upi = displayedBills
      .filter((item) => item.bill.paymentMode === 'UPI')
      .reduce((acc, item) => acc + item.bill.totalAmount, 0);

    return {
      total,
      cash,
      upi,
      count: displayedBills.length
    };
  }, [displayedBills]);

  const [showRawMaterialBreakdown, setShowRawMaterialBreakdown] = useState<boolean>(false);
  const [selectedExpenseMonth, setSelectedExpenseMonth] = useState<string>(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  });
  const [overheadByMonth, setOverheadByMonth] = useState<Record<string, string>>(() => {
    try {
      const raw = localStorage.getItem('mezbaan_profit_overhead_by_month_v1');
      if (raw) return JSON.parse(raw);
      const legacy = localStorage.getItem('mezbaan_profit_overhead_v1');
      const now = new Date();
      const curKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
      return legacy && parseFloat(legacy) > 0 ? { [curKey]: legacy } : {};
    } catch {
      return {};
    }
  });

  const profitAndPartnerMetrics = useMemo(() => {
    const recipes = loadItemRecipes();

    // Build normalized name -> recipe lookup from saved menu items in localStorage
    const recipeByName: Record<string, any> = {};
    for (const storageKey of ['mezbaan_menu_items', 'mezbaan_menu_items_v1']) {
      try {
        const rawMenu = localStorage.getItem(storageKey);
        const parsedMenu = rawMenu ? JSON.parse(rawMenu) : [];
        if (Array.isArray(parsedMenu)) {
          for (const m of parsedMenu) {
            const rec = recipes[Number(m.id)];
            if (rec && m.name) {
              recipeByName[String(m.name).trim().toLowerCase()] = rec;
            }
          }
        }
      } catch {}
    }

    let recipeMakingCost = 0;
    const itemBreakdownMap: Record<string, { name: string; qtySold: number; unitCost: number; totalCost: number; hasRecipe: boolean }> = {};

    for (const entry of displayedBills) {
      const items = Array.isArray(entry.items) ? entry.items : [];
      for (const line of items) {
        const menuId = Number((line as any).menuItemId ?? (line as any).id ?? 0);
        const itemName = String((line as any).itemName || (line as any).name || `Item #${menuId}`);
        const normName = itemName.trim().toLowerCase();
        const qty = Number((line as any).quantity ?? (line as any).qty ?? 0);
        const recipe = recipes[menuId] || recipeByName[normName];
        const unitRecipeCost = calculateRecipeCost(recipe);
        const lineCost = unitRecipeCost * qty;
        recipeMakingCost += lineCost;

        const key = `${menuId}_${itemName}`;
        if (!itemBreakdownMap[key]) {
          itemBreakdownMap[key] = {
            name: itemName,
            qtySold: 0,
            unitCost: unitRecipeCost,
            totalCost: 0,
            hasRecipe: Boolean(recipe && unitRecipeCost > 0)
          };
        }
        itemBreakdownMap[key].qtySold += qty;
        itemBreakdownMap[key].totalCost += lineCost;
      }
    }

    const rawMaterialItems = Object.values(itemBreakdownMap).sort((a, b) => b.totalCost - a.totalCost || b.qtySold - a.qtySold);

    // Match Staff Khata & Salary payments within the displayedBills date window
    const khataState = loadStaffKhata();
    const validDates = new Set<string>();
    for (const entry of displayedBills) {
      const ts = Number(entry.bill?.createdAt || 0);
      if (ts > 0) {
        const d = new Date(ts);
        const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
        validDates.add(key);
      }
    }

    // Also include today or current month keys when filter is active even if 0 bills
    const now = new Date();
    const todayKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const monthPrefix = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    if (selectedDayKey) validDates.add(selectedDayKey);
    else if (dateFilter === 'today') validDates.add(todayKey);

    const matchDate = (dateStr?: string) => {
      if (!dateStr) return false;
      if (dateFilter === 'all' && !selectedDayKey) return true;
      if (dateFilter === 'month' && !selectedDayKey) return dateStr.startsWith(monthPrefix);
      return validDates.has(dateStr);
    };

    const staffKhataCost = (Array.isArray(khataState.entries) ? khataState.entries : [])
      .filter((e) => matchDate(e.date))
      .reduce((sum, e) => sum + (Number(e.amount) || 0), 0);

    const staffSalaryCost = (Array.isArray(khataState.salaryPayments) ? khataState.salaryPayments : [])
      .filter((p) => matchDate(p.paidDate))
      .reduce((sum, p) => sum + (Number(p.amount) || 0), 0);

    const overhead =
      selectedDayKey
        ? 0
        : dateFilter === 'month'
        ? Math.max(0, parseFloat(overheadByMonth[monthPrefix] || '0') || 0)
        : dateFilter === 'all'
        ? Object.values(overheadByMonth).reduce((s, v) => s + Math.max(0, parseFloat(v || '0') || 0), 0)
        : 0;
    const totalExpenses = recipeMakingCost + staffKhataCost + staffSalaryCost + overhead;
    const netProfit = scopeMetrics.total - totalExpenses;
    const partnerShare5 = netProfit > 0 ? Math.round(netProfit * 0.05 * 100) / 100 : 0;
    const ownerShare95 = netProfit > 0 ? Math.round((netProfit - partnerShare5) * 100) / 100 : netProfit;

    let purchaseLedgerTotal = 0;
    for (const [dKey, dayEntries] of Object.entries(purchaseLedger || {})) {
      if (matchDate(dKey) && dayEntries && typeof dayEntries === 'object') {
        for (const ent of Object.values(dayEntries as Record<string, any>)) {
          purchaseLedgerTotal += (Number(ent?.qty) || 0) * (Number(ent?.rate) || 0);
        }
      }
    }

    return {
      recipeMakingCost: Math.round(recipeMakingCost * 100) / 100,
      purchaseLedgerTotal: Math.round(purchaseLedgerTotal * 100) / 100,
      rawMaterialItems,
      staffExpense: Math.round((staffKhataCost + staffSalaryCost) * 100) / 100,
      overhead,
      netProfit: Math.round(netProfit * 100) / 100,
      partnerShare5,
      ownerShare95
    };
  }, [displayedBills, scopeMetrics.total, dateFilter, selectedDayKey, overheadByMonth, purchaseLedger]);

  const selectedDayData = useMemo(() => {
    if (!selectedDayKey) return null;
    return currentWeekDays.find((d) => d.dateKey === selectedDayKey) || null;
  }, [selectedDayKey, currentWeekDays]);

  const handleBillClick = (item: BillWithItems) => {
    const b = item.bill;
    const receipt: ReceiptData = {
      billNumber: b.billNumber,
      timestampMillis: b.timestamp,
      lines: item.items.map((i) => ({
        name: i.itemName,
        qty: i.quantity,
        unitPrice: i.unitPrice,
        lineTotal: i.lineTotal
      })),
      subtotal: b.subtotal,
      taxRate: b.taxRate,
      taxAmount: b.taxAmount,
      discountAmount: b.discountAmount,
      total: b.totalAmount,
      paymentMode: b.paymentMode as PaymentMode,
      cashReceived: b.cashReceived,
      changeGiven: b.changeGiven,
      staffName: b.staffName,
      customerName: b.customerName,
      gstin: b.gstin ?? '07AAAAA0000A1Z5'
    };
    onSelectReceipt(receipt);
  };

  // Custom Recharts Tooltip for Weekly Revenue
  const CustomBarTooltip = ({ active, payload }: any) => {
    if (!active || !payload || !payload.length) return null;
    const d: DayData = payload[0].payload;

    return (
      <div className="bg-white/95 backdrop-blur-xs border border-[#E2E4E8] rounded-xl p-3 shadow-lg text-xs max-w-[220px]">
        <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-[#E2E4E8]/60 mb-2">
          <span className="font-bold text-[#1E1E24]">{d.fullDate}</span>
          {d.isToday && (
            <span className="px-1.5 py-0.5 rounded-sm text-[10px] font-bold bg-[#FF6B35]/15 text-[#FF6B35]">
              Today
            </span>
          )}
        </div>

        <div className="space-y-1">
          <div className="flex items-center justify-between">
            <span className="text-[#6B6B75]">Revenue:</span>
            <span className="font-bold text-[#FF6B35] text-sm">₹{formatPrice(d.revenue)}</span>
          </div>

          <div className="flex items-center justify-between">
            <span className="text-[#6B6B75]">Total Orders:</span>
            <span className="font-semibold text-[#1E1E24]">{d.billsCount} bills</span>
          </div>

          {d.billsCount > 0 && (
            <>
              <div className="flex items-center justify-between">
                <span className="text-[#6B6B75]">Avg Order:</span>
                <span className="font-medium text-[#1E1E24]">₹{formatPrice(Math.round(d.avgBill))}</span>
              </div>
              <div className="pt-1.5 border-t border-[#E2E4E8]/40 flex items-center justify-between text-[11px] text-[#6B6B75]">
                <span>Cash: ₹{formatPrice(d.cashAmount)}</span>
                <span>UPI: ₹{formatPrice(d.upiAmount)}</span>
              </div>
            </>
          )}

          {d.revenue === 0 && !d.isFuture && (
            <p className="text-[11px] text-neutral-400 italic pt-1">No orders recorded</p>
          )}
        </div>

        <div className="mt-2 text-[10px] text-neutral-400 font-medium text-center">
          Tap bar to filter bills
        </div>
      </div>
    );
  };

  const shareCustomerKhataOnWhatsApp = (cust: {
    displayName: string;
    phone?: string;
    totalUdhaar: number;
    totalPaid: number;
    balance: number;
    txs: Array<{ type: string; amount: number; description?: string; note?: string; dateStr?: string }>;
  }) => {
    const recentLines = cust.txs
      .slice(0, 10)
      .map((t) => {
        const dt = t.dateStr || "";
        const label = t.type === "UDHAAR" ? "Balance" : "Paid";
        const desc = (t.description || t.note || "").trim();
        return `• ${dt ? dt + " - " : ""}${label}: ₹${formatPrice(t.amount)}${desc ? " (" + desc + ")" : ""}`;
      })
      .join("\n");

    const msg = [
      `*MEZBAAN — Account Balance*`,
      `Customer: *${cust.displayName}*`,
      `Total Amount: ₹${formatPrice(cust.totalUdhaar)}`,
      `Total Paid: ₹${formatPrice(cust.totalPaid)}`,
      `*Balance Due: ₹${formatPrice(cust.balance)}*`,
      recentLines ? `\n*Recent Entries:*\n${recentLines}` : "",
      `\nThank you! — Mezbaan`
    ]
      .filter(Boolean)
      .join("\n");

    const digits = (cust.phone || "").replace(/\D/g, "");
    const phoneParam = digits.length === 10 ? `91${digits}` : digits.length > 10 ? digits : "";
    const url = phoneParam
      ? `https://wa.me/${phoneParam}?text=${encodeURIComponent(msg)}`
      : `https://wa.me/?text=${encodeURIComponent(msg)}`;
    window.open(url, "_blank");
  };

  return (
    <div className="flex-1 overflow-y-auto p-4 max-w-4xl mx-auto w-full pb-24">
      {/* Screen Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-4">
        <div>
          <h2 className="text-xl font-bold text-[#1E1E24] tracking-tight">Sales & Performance</h2>
          <p className="text-xs text-[#6B6B75] mt-0.5">
            Weekly revenue trends, daily breakdown, and transaction ledger
          </p>
        </div>

        {/* Switch between Sales, Customer Khata & Daily Purchase */}
        <div className="grid grid-cols-3 gap-1 bg-[#F4F5F7] p-1 rounded-xl border border-[#E2E4E8] mt-3 mb-2">
          <button
            type="button"
            onClick={() => setSalesMainTab('BILLS')}
            className={`py-2 px-1 rounded-lg text-[11px] sm:text-xs font-bold transition-all ${
              salesMainTab === 'BILLS'
                ? 'bg-[#1E1E24] text-white shadow-2xs'
                : 'text-[#6B6B75] hover:text-[#1E1E24]'
            }`}
          >
            Sales & Bills
          </button>
          <button
            type="button"
            onClick={() => {
              setCustTxs(loadCustomerKhata());
              setSalesMainTab('CUSTOMER_KHATA');
            }}
            className={`py-2 px-1 rounded-lg text-[11px] sm:text-xs font-bold transition-all ${
              salesMainTab === 'CUSTOMER_KHATA'
                ? 'bg-[#FF6B35] text-white shadow-2xs'
                : 'text-[#6B6B75] hover:text-[#1E1E24]'
            }`}
          >
            📒 Khata
          </button>
          <button
            type="button"
            onClick={() => {
              setPurchaseCatalog(loadPurchaseCatalog());
              setPurchaseLedger(loadPurchaseLedger());
              setSalesMainTab('DAILY_PURCHASE');
            }}
            className={`py-2 px-1 rounded-lg text-[11px] sm:text-xs font-bold transition-all ${
              salesMainTab === 'DAILY_PURCHASE'
                ? 'bg-emerald-600 text-white shadow-2xs'
                : 'text-[#6B6B75] hover:text-[#1E1E24]'
            }`}
          >
            🛒 Purchase
          </button>
        </div>

        {salesMainTab === 'CUSTOMER_KHATA' && (() => {
          // Group transactions by customerName (case-insensitive)
          const grouped = new Map<string, {
            displayName: string;
            phone: string;
            totalUdhaar: number;
            totalPaid: number;
            balance: number;
            txs: CustomerKhataTx[];
          }>();

          for (const tx of custTxs) {
            const key = tx.customerName.trim().toLowerCase();
            const existing = grouped.get(key) || {
              displayName: tx.customerName.trim(),
              phone: tx.phone || '',
              totalUdhaar: 0,
              totalPaid: 0,
              balance: 0,
              txs: []
            };
            if (tx.phone && !existing.phone) existing.phone = tx.phone;
            existing.txs.push(tx);
            if (tx.type === 'UDHAAR') existing.totalUdhaar += tx.amount;
            else existing.totalPaid += tx.amount;
            existing.balance = existing.totalUdhaar - existing.totalPaid;
            grouped.set(key, existing);
          }

          const customerAccounts = Array.from(grouped.entries())
            .map(([key, val]) => ({ key, ...val }))
            .filter((c) => !khataSearch.trim() || c.displayName.toLowerCase().includes(khataSearch.trim().toLowerCase()) || c.phone.includes(khataSearch.trim()))
            .sort((a, b) => b.balance - a.balance);

          const totalMarketBalance = customerAccounts.reduce((acc, c) => acc + Math.max(0, c.balance), 0);

          return (
            <div className="space-y-4 mt-3">
              {/* Total Udhaar Summary + Add Button */}
              <div className="bg-white rounded-2xl border border-[#E2E4E8] p-4 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <span className="text-xs text-[#6B6B75] font-medium block">Total Customer Balance Due (Udhaar)</span>
                  <span className="text-2xl font-extrabold text-[#FF6B35]">₹{formatPrice(totalMarketBalance)}</span>
                </div>

                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setModalTxType('UDHAAR');
                      setModalCustName('');
                      setModalCustPhone('');
                      setModalAmount('');
                      setModalNote('');
                      setModalDate(getTodayStr());
                      setShowCustModal(true);
                    }}
                    className="py-2 px-3 bg-[#1E1E24] text-white rounded-xl text-xs font-bold"
                  >
                    + Add Udhaar
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setModalTxType('PAYMENT');
                              setModalPayMode('CASH');
                      setModalCustName('');
                      setModalCustPhone('');
                      setModalAmount('');
                      setModalNote('Cash Jama');
                      setModalDate(getTodayStr());
                      setShowCustModal(true);
                    }}
                    className="py-2 px-3 bg-emerald-600 text-white rounded-xl text-xs font-bold"
                  >
                    + Jama / Payment
                  </button>
                </div>
              </div>

              {/* Search Customer */}
              <div className="relative">
                <Search className="w-4 h-4 text-[#6B6B75] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={khataSearch}
                  onChange={(e) => setKhataSearch(e.target.value)}
                  placeholder="Search customer name or phone..."
                  className="w-full pl-9 pr-3 py-2.5 bg-white border border-[#E2E4E8] rounded-xl text-xs text-[#1E1E24]"
                />
              </div>

              {/* Customer List */}
              {customerAccounts.length === 0 ? (
                <div className="bg-white rounded-2xl border border-[#E2E4E8] p-8 text-center">
                  <p className="font-bold text-sm text-[#1E1E24]">No Customer Khata records yet</p>
                  <p className="text-xs text-[#6B6B75] mt-1">
                    Select "CUSTOMER KHATA" during Billing checkout or click "+ Add Udhaar" above.
                  </p>
                </div>
              ) : (
                <div className="space-y-3">
                  {customerAccounts.map((cust) => {
                    const isExp = expandedCustKey === cust.key;
                    return (
                      <div key={cust.key} className="bg-white rounded-2xl border border-[#E2E4E8] p-4 shadow-2xs">
                        <div
                          onClick={() => setExpandedCustKey(isExp ? null : cust.key)}
                          className="flex items-center justify-between cursor-pointer"
                        >
                          <div>
                            <h4 className="font-bold text-sm text-[#1E1E24]">{cust.displayName}</h4>
                            {cust.phone && <span className="text-[11px] text-[#6B6B75] block">📞 {cust.phone}</span>}
                            <span className="text-[11px] text-[#6B6B75] block mt-0.5">
                              Total Udhaar: ₹{formatPrice(cust.totalUdhaar)} • Paid: ₹{formatPrice(cust.totalPaid)}
                            </span>
                          </div>

                          <div className="text-right">
                            <span className="text-[10px] text-[#6B6B75] block">Balance Due</span>
                            <span className={`text-base font-extrabold ${cust.balance > 0 ? 'text-red-600' : 'text-emerald-600'}`}>
                              ₹{formatPrice(cust.balance)}
                            </span>
                          </div>
                        </div>

                        <div className="flex items-center gap-2 mt-3 pt-2.5 border-t border-[#E2E4E8]/70">
                          <button
                            type="button"
                            onClick={() => {
                              setModalTxType('PAYMENT');
                              setModalCustName(cust.displayName);
                              setModalCustPhone(cust.phone);
                              setModalAmount(cust.balance > 0 ? cust.balance.toString() : '');
                              setModalNote('Balance Payment Received');
                              setModalDate(getTodayStr());
                              setShowCustModal(true);
                            }}
                            className="text-[11px] font-bold px-2.5 py-1.5 rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-200"
                          >
                            + Receive Payment
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              setModalTxType('UDHAAR');
                              setModalCustName(cust.displayName);
                              setModalCustPhone(cust.phone);
                              setModalAmount('');
                              setModalNote('');
                              setModalDate(getTodayStr());
                              setShowCustModal(true);
                            }}
                            className="text-[11px] font-bold px-2.5 py-1.5 rounded-lg bg-orange-50 text-orange-700 border border-orange-200"
                          >
                            + Add Udhaar
                          </button>

                          <button
                            type="button"
                            onClick={() => shareCustomerKhataOnWhatsApp(cust)}
                            className="text-[11px] font-bold px-2.5 py-1.5 rounded-lg bg-[#25D366]/15 text-[#128C7E] border border-[#25D366]/40 hover:bg-[#25D366]/25 active:scale-95 transition-all"
                          >
                            📲 WhatsApp
                          </button>

                          <button
                            type="button"
                            onClick={() => setExpandedCustKey(isExp ? null : cust.key)}
                            className="ml-auto text-[11px] font-semibold text-[#6B6B75]"
                          >
                            {isExp ? 'Hide ▲' : `History (${cust.txs.length}) ▼`}
                          </button>
                        </div>

                        {isExp && (
                          <div className="mt-3 pt-2.5 border-t border-[#E2E4E8] space-y-2">
                            {cust.txs.map((tx) => (
                              <div key={tx.id} className="flex items-center justify-between text-xs bg-[#F8F9FA] p-2.5 rounded-xl border border-[#E2E4E8]">
                                <div>
                                  <div className="flex items-center gap-1.5">
                                    <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${tx.type === 'UDHAAR' ? 'bg-red-100 text-red-800' : 'bg-emerald-100 text-emerald-800'}`}>
                                      {tx.type === 'UDHAAR' ? 'UDHAAR' : 'JAMA'}
                                    </span>
                                    <span className="font-semibold text-[#1E1E24]">{tx.description}</span>
                                  </div>
                                  <span className="text-[10px] text-[#6B6B75] block mt-0.5">{tx.dateStr}</span>
                                </div>
                                <div className="flex items-center gap-2">
                                  <span className={`font-bold ${tx.type === 'UDHAAR' ? 'text-red-600' : 'text-emerald-600'}`}>
                                    {tx.type === 'UDHAAR' ? '+' : '-'}₹{formatPrice(tx.amount)}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      deleteCustomerKhataTx(tx.id);
                                      setCustTxs(loadCustomerKhata());
                                    }}
                                    className="text-red-500 p-1"
                                  >
                                    ✕
                                  </button>
                                </div>
                              </div>
                            ))}

                            <button
                              type="button"
                              onClick={() => {
                                if (window.confirm(`Clear all Khata history for ${cust.displayName}?`)) {
                                  clearCustomerAccount(cust.displayName);
                                  setCustTxs(loadCustomerKhata());
                                }
                              }}
                              className="w-full py-2 rounded-xl border border-[#E2E4E8] text-xs font-bold text-[#6B6B75] hover:text-red-600"
                            >
                              Delete Customer Khata Record
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Add Udhaar / Receive Payment Modal */}
              {showCustModal && (
                <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
                  <div className="bg-white rounded-2xl max-w-sm w-full shadow-2xl overflow-hidden p-4 space-y-3">
                    <div className="flex items-center justify-between border-b border-[#E2E4E8] pb-2.5">
                      <h3 className="font-bold text-base text-[#1E1E24]">
                        {modalTxType === 'PAYMENT' ? 'Receive Customer Payment' : 'Add Customer Udhaar'}
                      </h3>
                      <button type="button" onClick={() => setShowCustModal(false)} className="text-neutral-400">✕</button>
                    </div>

                    <div className="space-y-3">
                      <div>
                        <label className="block text-xs font-semibold text-[#1E1E24] mb-1">Customer Name *</label>
                        <input
                          type="text"
                          value={modalCustName}
                          onChange={(e) => setModalCustName(e.target.value)}
                          placeholder="e.g. Sameer"
                          className="w-full px-3 py-2 bg-[#F8F9FA] border border-[#E2E4E8] rounded-xl text-sm font-bold text-[#1E1E24]"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-semibold text-[#1E1E24] mb-1">Phone (Optional)</label>
                        <input
                          type="tel"
                          value={modalCustPhone}
                          onChange={(e) => setModalCustPhone(e.target.value)}
                          placeholder="98XXXXXXXX"
                          className="w-full px-3 py-2 bg-[#F8F9FA] border border-[#E2E4E8] rounded-xl text-xs text-[#1E1E24]"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-semibold text-[#1E1E24] mb-1">Amount (₹) *</label>
                        <input
                          type="number"
                          step="any"
                          value={modalAmount}
                          onChange={(e) => setModalAmount(e.target.value)}
                          placeholder="e.g. 250"
                          className="w-full px-3 py-2 bg-[#F8F9FA] border border-[#E2E4E8] rounded-xl text-sm font-bold text-[#1E1E24]"
                        />
                      </div>

                      {modalTxType === 'PAYMENT' && (
                        <div>
                          <label className="block text-xs font-semibold text-[#1E1E24] mb-1">
                            Payment Mode (Adds to Today's Sales)
                          </label>
                          <div className="grid grid-cols-2 gap-2">
                            <button
                              type="button"
                              onClick={() => setModalPayMode("CASH")}
                              className={`py-2 rounded-xl text-xs font-bold border ${modalPayMode === "CASH" ? "bg-emerald-600 text-white border-emerald-600" : "bg-[#F8F9FA] text-[#1E1E24] border-[#E2E4E8]"}`}
                            >
                              💵 CASH
                            </button>
                            <button
                              type="button"
                              onClick={() => setModalPayMode("UPI")}
                              className={`py-2 rounded-xl text-xs font-bold border ${modalPayMode === "UPI" ? "bg-emerald-600 text-white border-emerald-600" : "bg-[#F8F9FA] text-[#1E1E24] border-[#E2E4E8]"}`}
                            >
                              📱 UPI
                            </button>
                          </div>
                        </div>
                      )}

                      <div>
                        <label className="block text-xs font-semibold text-[#1E1E24] mb-1">Date</label>
                        <input
                          type="date"
                          value={modalDate}
                          onChange={(e) => e.target.value && setModalDate(e.target.value)}
                          className="w-full px-3 py-2 bg-[#F8F9FA] border border-[#E2E4E8] rounded-xl text-xs font-bold text-[#1E1E24]"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-semibold text-[#1E1E24] mb-1">Note / Items</label>
                        <input
                          type="text"
                          value={modalNote}
                          onChange={(e) => setModalNote(e.target.value)}
                          placeholder="e.g. 2 Zinger Burger / Cash Jama"
                          className="w-full px-3 py-2 bg-[#F8F9FA] border border-[#E2E4E8] rounded-xl text-xs text-[#1E1E24]"
                        />
                      </div>

                      <div className="flex gap-2 pt-2">
                        <button
                          type="button"
                          onClick={() => setShowCustModal(false)}
                          className="flex-1 py-2.5 rounded-xl border border-[#E2E4E8] text-xs font-semibold text-[#6B6B75]"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const amt = parseFloat(modalAmount);
                            const cleanName = modalCustName.trim();
                            if (!cleanName || isNaN(amt) || amt <= 0) return;
                            const desc = modalNote.trim() || (modalTxType === 'PAYMENT' ? 'Payment Received' : 'Food Udhaar');
                            addCustomerKhataTx(
                              cleanName,
                              modalTxType,
                              amt,
                              modalTxType === 'PAYMENT' ? `${desc} (${modalPayMode})` : desc,
                              modalCustPhone,
                              modalDate
                            );
                            if (modalTxType === 'PAYMENT') {
                              try {
                                const rawBills = localStorage.getItem("mezban_bills");
                                const billsList = rawBills ? JSON.parse(rawBills) : [];
                                const dObj = modalDate ? new Date(`${modalDate}T${new Date().toTimeString().slice(0, 8)}`) : new Date();
                                const ts = isNaN(dObj.getTime()) ? Date.now() : dObj.getTime();
                                const ymd = (modalDate || getTodayStr()).replace(/-/g, "");
                                const kId = Date.now();
                                const khataBill = {
                                  bill: {
                                    id: kId,
                                    billNumber: `KHT-${ymd}-${String(Math.floor(1000 + Math.random() * 9000))}`,
                                    timestamp: ts,
                                    customerName: cleanName,
                                    subtotal: amt,
                                    discountAmount: 0,
                                    taxRate: 0,
                                    taxAmount: 0,
                                    totalAmount: amt,
                                    paymentMode: modalPayMode,
                                    cashReceived: modalPayMode === "CASH" ? amt : null,
                                    changeGiven: modalPayMode === "CASH" ? 0 : null,
                                    staffName: "Admin",
                                    itemCount: 1,
                                    gstin: ""
                                  },
                                  items: [
                                    {
                                      id: kId + 1,
                                      billId: kId,
                                      itemId: 99999,
                                      itemName: `Khata Recovery (${cleanName})`,
                                      unitPrice: amt,
                                      quantity: 1,
                                      lineTotal: amt
                                    }
                                  ]
                                };
                                billsList.unshift(khataBill);
                                localStorage.setItem("mezban_bills", JSON.stringify(billsList));
                                window.dispatchEvent(new CustomEvent("mezbaan-bills-updated", { detail: billsList }));
                              } catch (err) {
                                console.error("Khata bill sync err:", err);
                              }
                            }
                            setCustTxs(loadCustomerKhata());
                            setShowCustModal(false);
                          }}
                          className="flex-1 py-2.5 rounded-xl bg-[#1E1E24] text-white text-xs font-bold active:scale-95"
                        >
                          Save Entry
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </div>
          );
        })()}

      </div>
        {salesMainTab === 'DAILY_PURCHASE' && (() => {
          const dayMap = purchaseLedger[purchaseDate] || {};

          const updateEntry = (item: PurchaseCatalogItem, nextQty: number, nextRate?: number) => {
            const cleanQty = Math.max(0, Number.isFinite(nextQty) ? nextQty : 0);
            const currentRate = nextRate !== undefined
              ? (Number.isFinite(nextRate) ? Math.max(0, nextRate) : 0)
              : (dayMap[item.id]?.rate !== undefined ? dayMap[item.id].rate : item.defaultRate);

            const updatedDay = { ...dayMap };
            if (cleanQty === 0 && nextRate === undefined) {
              delete updatedDay[item.id];
            } else {
              updatedDay[item.id] = { itemId: item.id, qty: cleanQty, rate: currentRate };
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
              <div className="grid grid-cols-2 gap-1.5 bg-white p-1.5 rounded-2xl border border-[#E2E4E8] shadow-2xs">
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
              </div>

              {purchaseSubTab === 'RECIPE_RATES' ? (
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



      {salesMainTab === 'BILLS' && (<>

        <div className="flex flex-wrap items-center gap-1.5 bg-[#F4F5F7] p-1 rounded-xl border border-[#E2E4E8]">
          {(
            [
              { id: 'today', label: 'Today' },
              { id: 'week', label: 'This Week' },
              { id: 'month', label: 'This Month' },
              { id: 'all', label: 'All Time' }
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => {
                setDateFilter(t.id);
                setSelectedDayKey(null);
              }}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                dateFilter === t.id && !selectedDayKey
                  ? 'bg-white text-[#FF6B35] shadow-xs font-bold'
                  : 'text-[#6B6B75] hover:text-[#1E1E24]'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

      {/* Net Profit & Partner 5% Share Card (Auto-updates with Today / Week / Month / All Time filter) */}
      <div className="bg-white rounded-2xl border border-[#E2E4E8] p-4 shadow-xs mb-4 space-y-3">
        <div className="flex items-center justify-between">
          <div>
            <span className="text-[11px] font-bold uppercase tracking-wider text-[#6B6B75]">
              {selectedDayKey
                ? `Profit & Partner Share (${selectedDayKey})`
                : dateFilter === 'today'
                ? "Today's Net Profit & Partner (5%)"
                : dateFilter === 'week'
                ? "This Week Profit & Partner (5%)"
                : dateFilter === 'month'
                ? "Monthly Net Profit & Partner (5%)"
                : "All-Time Net Profit & Partner (5%)"}
            </span>
            <div className="flex items-baseline gap-2 mt-0.5">
              <span className={`text-xl font-extrabold ${profitAndPartnerMetrics.netProfit >= 0 ? 'text-emerald-600' : 'text-red-600'}`}>
                ₹{formatPrice(profitAndPartnerMetrics.netProfit)}
              </span>
              <span className="text-[11px] text-[#6B6B75]">Net Profit</span>
            </div>
          </div>

          <div className="bg-[#FF6B35]/10 border border-[#FF6B35]/30 rounded-xl px-3 py-2 text-right">
            <span className="block text-[10px] font-bold uppercase text-[#FF6B35]">Partner Share (5%)</span>
            <span className="text-base font-extrabold text-[#1E1E24]">
              ₹{formatPrice(profitAndPartnerMetrics.partnerShare5)}
            </span>
          </div>
        </div>

        <div className="grid grid-cols-3 gap-2 pt-2 border-t border-[#E2E4E8]/70 text-[11px]">
          <button
            type="button"
            onClick={() => setShowRawMaterialBreakdown(!showRawMaterialBreakdown)}
            className={`text-left rounded-xl p-2 border transition-all ${
              showRawMaterialBreakdown
                ? 'bg-amber-50 border-amber-300 ring-1 ring-amber-300'
                : 'bg-[#F8F9FA] border-transparent hover:border-[#E2E4E8]'
            }`}
          >
            <span className="text-[#6B6B75] flex items-center justify-between">
              <span>Raw Material</span>
              <span className="text-[9px] font-bold text-[#FF6B35]">{showRawMaterialBreakdown ? '▲' : '▼'}</span>
            </span>
            <span className="font-bold text-[#1E1E24] block mt-0.5">
              ₹{formatPrice(profitAndPartnerMetrics.recipeMakingCost)}
            </span>
            <span className="text-[9px] text-[#FF6B35] font-semibold">Tap for details</span>
          </button>
          <div className="bg-[#F8F9FA] rounded-xl p-2">
            <span className="text-[#6B6B75] block">Staff / Salary</span>
            <span className="font-bold text-[#1E1E24] block mt-0.5">₹{formatPrice(profitAndPartnerMetrics.staffExpense)}</span>
          </div>
          <div className="bg-[#F8F9FA] rounded-xl p-2">
            <span className="text-[#6B6B75] block">Owner (95%)</span>
            <span className="font-bold text-emerald-700 block mt-0.5">₹{formatPrice(profitAndPartnerMetrics.ownerShare95)}</span>
          </div>
        </div>

        {showRawMaterialBreakdown && (
          <div className="bg-[#F8F9FA] border border-[#E2E4E8] rounded-xl p-3 space-y-2.5 text-xs">
            <div className="flex items-center justify-between border-b border-[#E2E4E8] pb-2">
              <div>
                <div className="font-bold text-[#1E1E24]">Raw Material & Recipe Cost Breakdown</div>
                <div className="text-[10px] text-[#6B6B75]">
                  Purchase Ledger (Period): <strong className="text-[#1E1E24]">₹{formatPrice(profitAndPartnerMetrics.purchaseLedgerTotal)}</strong>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowRawMaterialBreakdown(false)}
                className="text-[11px] font-bold text-[#6B6B75] px-2 py-0.5 rounded-lg bg-white border border-[#E2E4E8]"
              >
                Close ✕
              </button>
            </div>

            {profitAndPartnerMetrics.rawMaterialItems.length === 0 ? (
              <div className="text-[11px] text-[#6B6B75] py-2 text-center">
                No sold items in this period.
              </div>
            ) : (
              <div className="max-h-48 overflow-y-auto divide-y divide-[#E2E4E8]/70">
                {profitAndPartnerMetrics.rawMaterialItems.map((it, idx) => (
                  <div key={idx} className="py-1.5 flex items-center justify-between gap-2 text-[11px]">
                    <div className="min-w-0">
                      <div className="font-bold text-[#1E1E24] truncate">{it.name}</div>
                      <div className="text-[10px] text-[#6B6B75]">
                        {it.hasRecipe
                          ? `${it.qtySold} sold × ₹${formatPrice(it.unitCost)} recipe cost`
                          : `${it.qtySold} sold • Recipe cost not set`}
                      </div>
                    </div>
                    <div className="text-right shrink-0 font-extrabold text-[#1E1E24]">
                      {it.hasRecipe ? `₹${formatPrice(it.totalCost)}` : <span className="text-amber-600 text-[10px]">₹0.00</span>}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {!selectedDayKey && dateFilter === 'month' && (
          <div className="flex items-center justify-between gap-2 pt-1 text-[11px]">
            <div className="flex items-center gap-1.5 min-w-0">
              <span className="text-[#6B6B75] shrink-0">Fixed Expense:</span>
              <input
                type="month"
                value={selectedExpenseMonth}
                onChange={(e) => {
                  if (e.target.value) setSelectedExpenseMonth(e.target.value);
                }}
                className="px-1.5 py-0.5 bg-[#F8F9FA] border border-[#E2E4E8] rounded-lg text-[10px] font-bold text-[#1E1E24]"
              />
            </div>
            <input
              type="number"
              min="0"
              step="any"
              value={overheadByMonth[selectedExpenseMonth] ?? ''}
              onChange={(e) => {
                const updated = { ...overheadByMonth, [selectedExpenseMonth]: e.target.value };
                setOverheadByMonth(updated);
                localStorage.setItem('mezbaan_profit_overhead_by_month_v1', JSON.stringify(updated));
              }}
              placeholder="0"
              className="w-20 px-2 py-1 text-right bg-[#F8F9FA] border border-[#E2E4E8] rounded-lg font-bold text-[#1E1E24]"
            />
          </div>
        )}
        {!selectedDayKey && dateFilter === 'all' && profitAndPartnerMetrics.overhead > 0 && (
          <div className="flex items-center justify-between gap-2 pt-1 text-[11px]">
            <span className="text-[#6B6B75]">Total Fixed Expense (All Months):</span>
            <span className="font-bold text-[#1E1E24]">₹{formatPrice(profitAndPartnerMetrics.overhead)}</span>
          </div>
        )}
      </div>

      {/* Recharts Bar Chart Card: Revenue Per Day for Current Week */}
      <div className="bg-white rounded-2xl border border-[#E2E4E8] p-4 sm:p-5 shadow-xs mb-5">
        {/* Chart Header & High-Level Metrics */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4 pb-3 border-b border-[#E2E4E8]/60">
          <div>
            <div className="flex items-center gap-2">
              <div className="w-7 h-7 rounded-lg bg-[#FF6B35]/10 flex items-center justify-center text-[#FF6B35]">
                <TrendingUp className="w-4 h-4" />
              </div>
              <h3 className="text-base font-bold text-[#1E1E24]">Sales Overview</h3>
            </div>
            <p className="text-xs text-[#6B6B75] mt-1">
              Revenue and transaction metrics for selected period
            </p>
          </div>

          {/* Quick Metrics Badges */}
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <div className="bg-[#F8F9FA] border border-[#E2E4E8] px-2.5 py-1 rounded-lg">
              <span className="text-[#6B6B75] text-[11px] block">Total Revenue</span>
              <span className="font-bold text-[#1E1E24]">₹{formatPrice(scopeMetrics.total)}</span>
            </div>

            <div className="bg-[#F8F9FA] border border-[#E2E4E8] px-2.5 py-1 rounded-lg">
              <span className="text-[#6B6B75] text-[11px] block">Daily Avg</span>
              <span className="font-bold text-[#1E1E24]">₹{formatPrice(Math.round(weekStats.avgDailyRevenue))}</span>
            </div>

            {weekStats.peakDay && (
              <div className="bg-amber-50 border border-amber-200 px-2.5 py-1 rounded-lg text-amber-900 flex items-center gap-1.5">
                <Award className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                <div>
                  <span className="text-amber-700 text-[11px] block">Peak Day</span>
                  <span className="font-bold">
                    {weekStats.peakDay.dayName} (₹{formatPrice(weekStats.peakDay.revenue)})
                  </span>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* The Recharts Bar Chart */}
        <div className="w-full h-64 sm:h-72">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={currentWeekDays}
              margin={{ top: 12, right: 8, left: -12, bottom: 4 }}
              onClick={(state: any) => {
                if (state && state.activePayload && state.activePayload.length) {
                  const clickedDay: DayData = state.activePayload[0].payload;
                  setSelectedDayKey((prev) => (prev === clickedDay.dateKey ? null : clickedDay.dateKey));
                }
              }}
            >
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#F1F3F5" />
              <XAxis
                dataKey="dayLabel"
                stroke="#6B6B75"
                fontSize={11}
                tickLine={false}
                axisLine={{ stroke: '#E2E4E8' }}
              />
              <YAxis
                stroke="#6B6B75"
                fontSize={11}
                tickLine={false}
                axisLine={false}
                tickFormatter={(val) => `₹${val >= 1000 ? (val / 1000).toFixed(val % 1000 === 0 ? 0 : 1) + 'k' : val}`}
              />
              <Tooltip content={<CustomBarTooltip />} cursor={{ fill: 'rgba(255, 107, 53, 0.05)' }} />
              <Bar
                dataKey="revenue"
                radius={[6, 6, 0, 0]}
                maxBarSize={44}
                isAnimationActive={true}
                className="cursor-pointer"
              >
                {currentWeekDays.map((entry) => {
                  const isSelected = selectedDayKey === entry.dateKey;
                  let barFill = '#2E3440'; // Default past day with sales: Slate Charcoal

                  if (entry.isToday) {
                    barFill = '#FF6B35'; // Today: Brand Coral Orange
                  } else if (entry.revenue === 0) {
                    barFill = '#E2E4E8'; // Zero revenue
                  }

                  if (isSelected) {
                    barFill = entry.isToday ? '#E55A2B' : '#1E1E24';
                  }

                  return (
                    <Cell
                      key={`cell-${entry.dateKey}`}
                      fill={barFill}
                      stroke={isSelected ? '#1E1E24' : 'transparent'}
                      strokeWidth={isSelected ? 1.5 : 0}
                    />
                  );
                })}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>

        {/* Chart Legend & Interactive Day Chips */}
        <div className="mt-3 pt-3 border-t border-[#E2E4E8]/60 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          {/* Legend */}
          <div className="flex items-center gap-3 text-xs text-[#6B6B75]">
            <div className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-xs bg-[#FF6B35]" />
              <span>Today</span>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-xs bg-[#2E3440]" />
              <span>Past Days</span>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-xs bg-[#E2E4E8]" />
              <span>No Sales</span>
            </div>
          </div>

          {/* Quick Day Selector Pills */}
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5">
            <button
              type="button"
              onClick={() => setSelectedDayKey(null)}
              className={`px-2.5 py-1 rounded-lg text-xs font-semibold whitespace-nowrap transition-all ${
                selectedDayKey === null
                  ? 'bg-[#1E1E24] text-white'
                  : 'bg-[#F8F9FA] text-[#6B6B75] border border-[#E2E4E8] hover:bg-neutral-100'
              }`}
            >
              All Week
            </button>
            {currentWeekDays.map((d) => (
              <button
                key={d.dateKey}
                type="button"
                onClick={() => setSelectedDayKey(selectedDayKey === d.dateKey ? null : d.dateKey)}
                className={`px-2.5 py-1 rounded-lg text-xs font-semibold whitespace-nowrap transition-all flex items-center gap-1 ${
                  selectedDayKey === d.dateKey
                    ? 'bg-[#1E1E24] text-white'
                    : d.isToday
                    ? 'bg-[#FF6B35]/15 text-[#FF6B35] border border-[#FF6B35]/30'
                    : 'bg-[#F8F9FA] text-[#6B6B75] border border-[#E2E4E8] hover:bg-neutral-100'
                }`}
              >
                <span>{d.dayName}</span>
                {d.revenue > 0 && (
                  <span className={`text-[10px] ${selectedDayKey === d.dateKey ? 'text-white/80' : 'text-[#1E1E24]'}`}>
                    ₹{formatPrice(d.revenue)}
                  </span>
                )}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Selected Scope Summary Cards */}
      <div className="mb-6">
        <div className="flex items-center justify-between mb-2.5">
          <div className="flex items-center gap-2">
            <Filter className="w-3.5 h-3.5 text-[#FF6B35]" />
            <h3 className="text-sm font-bold text-[#1E1E24]">
              {selectedDayData
                ? `Summary for ${selectedDayData.fullDate}${selectedDayData.isToday ? ' (Today)' : ''}`
                : "This Week's Overview"}
            </h3>
          </div>
          {selectedDayKey && (
            <button
              type="button"
              onClick={() => setSelectedDayKey(null)}
              className="text-xs text-[#FF6B35] font-semibold hover:underline flex items-center gap-1"
            >
              <RotateCcw className="w-3 h-3" />
              <span>Show Entire Week</span>
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          {/* Revenue */}
          <div className="bg-white p-4 rounded-2xl border border-[#E2E4E8] shadow-xs flex items-center justify-between">
            <div>
              <span className="text-xs text-[#6B6B75] font-medium block">
                {selectedDayKey ? 'Day Revenue' : 'Weekly Revenue'}
              </span>
              <span className="text-xl font-bold text-[#1E1E24] mt-0.5 block">
                ₹{formatPrice(scopeMetrics.total)}
              </span>
            </div>
            <div className="w-10 h-10 rounded-xl bg-[#FF6B35]/10 flex items-center justify-center text-[#FF6B35]">
              <DollarSign className="w-5 h-5" />
            </div>
          </div>

          {/* Bills Count */}
          <div className="bg-white p-4 rounded-2xl border border-[#E2E4E8] shadow-xs flex items-center justify-between">
            <div>
              <span className="text-xs text-[#6B6B75] font-medium block">Orders / Bills</span>
              <span className="text-xl font-bold text-[#1E1E24] mt-0.5 block">
                {scopeMetrics.count}
              </span>
            </div>
            <div className="w-10 h-10 rounded-xl bg-blue-50 flex items-center justify-center text-blue-600">
              <FileText className="w-5 h-5" />
            </div>
          </div>

          {/* Cash / UPI Breakdown */}
          <div className="bg-white p-4 rounded-2xl border border-[#E2E4E8] shadow-xs flex items-center justify-between">
            <div>
              <span className="text-xs text-[#6B6B75] font-medium block">Cash / UPI Breakdown</span>
              <span className="text-base font-bold text-[#1E1E24] mt-0.5 block">
                ₹{formatPrice(scopeMetrics.cash)}{' '}
                <span className="text-neutral-400 font-normal">/</span> ₹{formatPrice(scopeMetrics.upi)}
              </span>
            </div>
            <div className="w-10 h-10 rounded-xl bg-emerald-50 flex items-center justify-center text-emerald-600">
              <Wallet className="w-5 h-5" />
            </div>
          </div>
        </div>
      </div>

      {/* Transaction Bills Ledger */}
      <div className="space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h3 className="text-base font-bold text-[#1E1E24]">
              {selectedDayData ? `Bills on ${selectedDayData.dayName}, ${selectedDayData.dateFormatted}` : 'Transaction Ledger'}
            </h3>
            <span className="text-xs text-[#6B6B75]">
              Showing {filteredLedgerBills.length} recorded {filteredLedgerBills.length === 1 ? 'bill' : 'bills'}
            </span>
          </div>
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 w-full sm:w-auto">
            {/* Payment Mode Filter Pills */}
            <div className="flex items-center gap-1 bg-[#F8F9FA] p-1 rounded-xl border border-[#E2E4E8] overflow-x-auto">
              {(['ALL', 'CASH', 'UPI', 'OTHER'] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setPaymentFilter(mode)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition-all whitespace-nowrap ${
                    paymentFilter === mode
                      ? 'bg-[#1E1E24] text-white shadow-2xs'
                      : 'text-[#6B6B75] hover:text-[#1E1E24]'
                  }`}
                >
                  {mode === 'ALL' ? 'All Modes' : mode === 'OTHER' ? 'Card / Other' : mode}
                </button>
              ))}
            </div>

            <div className="relative w-full sm:w-56">
            <Search className="w-4 h-4 text-[#6B6B75] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search customer name, bill #..."
              className="w-full pl-9 pr-3 py-2 bg-white border border-[#E2E4E8] rounded-xl text-xs text-[#1E1E24] focus:outline-hidden focus:border-[#1E1E24]"
            />
            </div>
          </div>
        </div>

        {filteredLedgerBills.length === 0 ? (
          <div className="bg-white rounded-2xl border border-[#E2E4E8] p-8 text-center">
            <FileText className="w-12 h-12 text-[#6B6B75]/30 mx-auto mb-2" />
            <p className="font-semibold text-[#1E1E24] text-sm">No bills found for this selection</p>
            <p className="text-xs text-[#6B6B75] mt-1">
              {selectedDayKey
                ? 'Select another day or click "Show Entire Week" to view all records.'
                : 'Orders processed in the Billing tab will appear here.'}
            </p>
          </div>
        ) : (
          <div className="space-y-2">
            {filteredLedgerBills.map((item) => {
              const b = item.bill;
              return (
                <div
                  key={b.id}
                  onClick={() => handleBillClick(item)}
                  className="bg-white rounded-xl border border-[#E2E4E8] p-3.5 flex items-center justify-between hover:border-[#1E1E24] hover:shadow-xs cursor-pointer transition-all active:scale-[0.99]"
                >
                  <div className="flex items-center gap-3">
                    <div className="w-9 h-9 rounded-lg bg-[#F8F9FA] border border-[#E2E4E8] flex items-center justify-center text-[#1E1E24]">
                      {b.paymentMode === 'CASH' ? (
                        <Wallet className="w-4 h-4 text-amber-600" />
                      ) : (
                        <CreditCard className="w-4 h-4 text-blue-600" />
                      )}
                    </div>
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-sm text-[#1E1E24]">{b.billNumber}</span>
                        {b.customerName && (
                          <span className="text-[11px] font-semibold bg-amber-50 text-amber-800 border border-amber-200 px-2 py-0.5 rounded-md">
                            {b.customerName}
                          </span>
                        )}
                        <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-sm bg-[#F8F9FA] border border-[#E2E4E8] text-[#6B6B75]">
                          {b.itemCount} items
                        </span>
                      </div>
                      <span className="text-xs text-[#6B6B75] block mt-0.5">
                        {new Date(b.timestamp).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}{' '}
                        • {formatTime(b.timestamp)} • By {b.staffName}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-3">
                    <div className="text-right">
                      <span className="text-sm sm:text-base font-bold text-[#FF6B35] block">
                        ₹{formatPrice(b.totalAmount)}
                      </span>
                      <span className="text-[11px] font-medium text-[#1E1E24]">{b.paymentMode}</span>
                    </div>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleBillClick(item);
                      }}
                      title="Reprint Receipt via Bluetooth"
                      className="p-2 rounded-lg bg-[#F8F9FA] hover:bg-[#1E1E24] text-[#6B6B75] hover:text-white border border-[#E2E4E8] transition-colors"
                    >
                      <Printer className="w-4 h-4" />
                    </button>
                    <ArrowRight className="w-4 h-4 text-[#6B6B75]" />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </>)}
    </div>
  );
};
