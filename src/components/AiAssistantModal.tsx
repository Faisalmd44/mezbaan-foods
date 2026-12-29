import React, { useState, useMemo, useRef } from 'react';
import { BillWithItems, MenuItem, Staff, CartLine, PaymentMode, ReceiptData } from '../types';
import { loadPurchaseLedger } from '../utils/dailyPurchase';
import { loadStaffKhata } from '../utils/staffKhata';
import { loadItemRecipes, calculateRecipeCost } from '../utils/recipeCosting';
import { formatPrice } from '../utils/format';
import { parseBillCommand, ParsedBillDraft } from '../utils/aiBillParser';
import { getGstEnabled, getGstRate } from '../data/storage';
import { recordCustomerKhataSale } from '../khata/khataRevenue';
import { computeProfit, makePeriod } from '../finance/profit';
import { loadMenuNameSources, loadSalaryPayments } from '../finance/sources';
import { computeBillTotals, BillTotals } from '../finance/billTotals';
import { sumRupees } from '../finance/money';
import { authController } from '../auth/authController';
import { loadRefunds } from '../refunds/refunds';
import { loadExpenses } from '../expenses/expenses';
import { allowSaleNow } from '../closing/guards';
import { markAfterCloseSale } from '../closing/dailyClosing';
import { Sparkles, X, Send, TrendingUp, IndianRupee, AlertTriangle, Award } from 'lucide-react';

interface AiAssistantModalProps {
  isOpen: boolean;
  onClose: () => void;
  bills: BillWithItems[];
  menuItems: MenuItem[];
  staffList: Staff[];
  currentStaffName?: string;
  /** App's order handler (same one POS uses). */
  createOrderTransaction: (
    subtotal: number,
    taxRate: number,
    taxAmount: number,
    discountAmount: number,
    totalAmount: number,
    paymentMode: PaymentMode,
    cashReceived: number | null,
    changeGiven: number | null,
    staffName: string,
    cartLines: CartLine[],
    customerName?: string
  ) => ReceiptData;
  onBillCreated?: () => void;
}

type PendingDraft = ParsedBillDraft & { totals: BillTotals };

interface ChatMessage {
  id: string;
  sender: 'USER' | 'AI';
  text: string;
}

function getMonthKey(ts: number): string {
  const d = new Date(ts);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

function getPrevMonthKey(ym: string): string {
  const [yStr, mStr] = ym.split('-');
  let y = parseInt(yStr, 10);
  let m = parseInt(mStr, 10) - 1;
  if (m <= 0) {
    m = 12;
    y -= 1;
  }
  return `${y}-${String(m).padStart(2, '0')}`;
}

export const AiAssistantModal: React.FC<AiAssistantModalProps> = ({
  isOpen,
  onClose,
  bills,
  menuItems,
  staffList,
  currentStaffName,
  createOrderTransaction,
  onBillCreated
}) => {
  const [query, setQuery] = useState('');
  const [pendingDraft, setPendingDraft] = useState<PendingDraft | null>(null);
  const savingRef = useRef(false);
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: 'welcome',
      sender: 'AI',
      text: 'Salam! Main Mezbaan Business AI hoon. Neeche kisi bhi sawal par tap karein ya apna business question poochein — main aapke live Sales, Purchase, Staff aur Recipe Cost data se exact jawab doonga.'
    }
  ]);

  const analytics = useMemo(() => {
    try {
    const now = new Date();
    const curMonth = getMonthKey(now.getTime());
    const prevMonth = getPrevMonthKey(curMonth);

    const recipes = loadItemRecipes();

    // Current & Previous month bills
    const safeBills = Array.isArray(bills) ? bills : [];
    const safeMenu = Array.isArray(menuItems) ? menuItems : [];
    const safeStaff = Array.isArray(staffList) ? staffList : [];
    const curBills = safeBills.filter((b) => b?.bill && getMonthKey(b.bill.timestamp) === curMonth);
    const prevBills = safeBills.filter((b) => b?.bill && getMonthKey(b.bill.timestamp) === prevMonth);

    const curSales = sumRupees(curBills.map((b) => b.bill.totalAmount));
    const prevSales = sumRupees(prevBills.map((b) => b.bill.totalAmount));

    // Same calculation as the Sales screen "Month" profit card (src/finance/profit.ts).
    const monthProfit = computeProfit({
      bills: curBills,
      period: makePeriod({ filter: 'month', now }),
      recipes,
      menuSources: [safeMenu, ...loadMenuNameSources()],
      staffKhata: loadStaffKhata(),
      salaryPayments: loadSalaryPayments(),
      overheadByMonth: {},
      purchaseLedger: loadPurchaseLedger(),
      refunds: loadRefunds(),
      expenses: loadExpenses()
    });

    const itemStats: Record<
      string,
      {
        name: string;
        curQty: number;
        curRev: number;
        prevQty: number;
        prevRev: number;
        unitPrice: number;
        makingCost: number;
        hasRecipe: boolean;
      }
    > = {};

    for (const m of safeMenu) {
      const rec = recipes[m.id];
      const cost = calculateRecipeCost(rec);
      itemStats[m.name.toLowerCase()] = {
        name: m.name,
        curQty: 0,
        curRev: 0,
        prevQty: 0,
        prevRev: 0,
        unitPrice: m.price,
        makingCost: cost,
        hasRecipe: !!rec && cost > 0
      };
    }

    for (const b of curBills) {
      for (const it of b.items || []) {
        const key = (it.itemName || '').toLowerCase();
        if (!itemStats[key]) {
          itemStats[key] = {
            name: it.itemName,
            curQty: 0,
            curRev: 0,
            prevQty: 0,
            prevRev: 0,
            unitPrice: it.unitPrice,
            makingCost: 0,
            hasRecipe: false
          };
        }
        itemStats[key].curQty += Number(it.quantity) || 0;
        itemStats[key].curRev += Number(it.lineTotal) || 0;
      }
    }

    for (const b of prevBills) {
      for (const it of b.items || []) {
        const key = (it.itemName || '').toLowerCase();
        if (!itemStats[key]) {
          itemStats[key] = {
            name: it.itemName,
            curQty: 0,
            curRev: 0,
            prevQty: 0,
            prevRev: 0,
            unitPrice: it.unitPrice,
            makingCost: 0,
            hasRecipe: false
          };
        }
        itemStats[key].prevQty += Number(it.quantity) || 0;
        itemStats[key].prevRev += Number(it.lineTotal) || 0;
      }
    }


    return {
      curMonth,
      prevMonth,
      curSales,
      prevSales,
      curBillsCount: curBills.length,
      prevBillsCount: prevBills.length,
      curPurchase: monthProfit.purchaseLedgerTotal,
      curTax: monthProfit.sales.taxCollected,
      curRevenue: monthProfit.revenue,
      recipeCost: monthProfit.recipeMakingCost,
      staffExpense: monthProfit.staffExpense,
      overhead: monthProfit.overhead,
      dayExpenses: monthProfit.dayExpenses,
      refunds: monthProfit.refunds,
      netProfit: monthProfit.netProfit,
      partnerShare5: monthProfit.partnerShare5,
      ownerShare95: monthProfit.ownerShare95,
      itemStats: Object.values(itemStats),
      staffCount: safeStaff.length
    };
    } catch {
      return {
        curMonth: "",
        prevMonth: "",
        curSales: 0,
        prevSales: 0,
        curBillsCount: 0,
        prevBillsCount: 0,
        curPurchase: 0,
        curTax: 0,
        curRevenue: 0,
        recipeCost: 0,
        staffExpense: 0,
        overhead: 0,
        dayExpenses: 0,
        refunds: 0,
        netProfit: 0,
        partnerShare5: 0,
        ownerShare95: 0,
        itemStats: [],
        staffCount: 0
      };
    }
  }, [bills, menuItems, staffList]);

  const handleConfirmDraft = async () => {
    if (!pendingDraft || savingRef.current) return;
    savingRef.current = true; // blocks a double tap from saving twice
    const draft = pendingDraft;
    try {
      // Phase 4e: a sale after today was closed needs Admin approval and is marked.
      const sale = await allowSaleNow();
      if (!sale.ok) return;
      const { totals } = draft;
      const hasName = draft.customerName && draft.customerName !== 'Walk-in';

      if (draft.paymentMode === 'KHATA') {
        // Same as POS "Customer Khata": an UDHAAR entry, no cash bill.
        if (!hasName) {
          setMessages((prev) => [
            ...prev,
            { id: `ask-${Date.now()}`, sender: 'AI', text: '❓ Khata ke liye customer ka naam batayein, jaise: "Rahman ke khata mein 2 zinger burger".' }
          ]);
          setPendingDraft(null);
          return;
        }
        const r = recordCustomerKhataSale({
          customerName: draft.customerName,
          totals: { subtotal: totals.subtotal, taxRate: totals.taxRate, taxAmount: totals.taxAmount, discountAmount: totals.discountAmount, total: totals.total },
          cartLines: draft.lines.map((l) => ({
            itemId: l.menuItem.id, name: l.menuItem.name, unitPrice: l.unitPrice, quantity: l.qty, isVeg: l.menuItem.isVeg, lineTotal: l.lineTotal
          })),
          staffName: currentStaffName || staffList[0]?.name || 'Admin',
          createOrder: createOrderTransaction
        });
        if (sale.afterClose && r.billNumber) markAfterCloseSale(sale.dateKey, r.billNumber);
      } else {
        const cartLines: CartLine[] = draft.lines.map((l) => ({
          itemId: l.menuItem.id,
          name: l.menuItem.name,
          unitPrice: l.unitPrice,
          quantity: l.qty,
          isVeg: l.menuItem.isVeg,
          lineTotal: l.lineTotal
        }));
        // Same path as POS checkout: saves the bill, deducts stock, syncs to Google Sheet.
        const receipt = createOrderTransaction(
          totals.subtotal,
          totals.taxRate,
          totals.taxAmount,
          totals.discountAmount,
          totals.total,
          draft.paymentMode,
          draft.paymentMode === 'CASH' ? totals.total : null,
          draft.paymentMode === 'CASH' ? 0 : null,
          currentStaffName || staffList[0]?.name || 'Admin',
          cartLines,
          hasName ? draft.customerName : undefined
        );
        if (sale.afterClose) markAfterCloseSale(sale.dateKey, receipt.billNumber);
      }

      setMessages((prev) => [
        ...prev,
        {
          id: `saved-${Date.now()}`,
          sender: 'AI',
          text: `✅ Bill saved! ${draft.customerName} — ₹${formatPrice(totals.total)} (${draft.paymentMode})${draft.paymentMode === 'KHATA' ? ' • Customer Khata mein add ho gaya!' : ' • Sales tab mein add ho gaya!'}`
        }
      ]);
      setPendingDraft(null);
      if (onBillCreated) onBillCreated();
    } catch (err: any) {
      setMessages((prev) => [
        ...prev,
        {
          id: `err-${Date.now()}`,
          sender: 'AI',
          text: `❌ Bill save nahi ho paya: ${err?.message || 'Unknown error'}`
        }
      ]);
    } finally {
      savingRef.current = false;
    }
  };

  const generateAnswer = (rawQ: string): string => {
    const parsed = parseBillCommand(rawQ, menuItems);
    if (parsed) {
      const totals = computeBillTotals({
        lineTotals: parsed.lines.map((l) => l.lineTotal),
        gstEnabled: getGstEnabled(),
        gstRate: getGstRate()
      });
      const draft: PendingDraft = { ...parsed, total: totals.total, totals };
      setPendingDraft(draft);
      return `🧾 Bill Draft ready hai (${draft.customerName} • ${draft.paymentMode}). Neeche check karke Confirm & Save dabayein!`;
    }
    const q = rawQ.toLowerCase();
    // Phase 3: profit, margins and costs are Admin-only.
    const canSeeProfit = authController.can('reports.profit');
    const profitOnly = 'Profit, margin aur cost ki details sirf Admin dekh sakte hain.';

    // 1. Profit query
    if (q.includes('profit') || q.includes('munafa') || q.includes('bachat') || q.includes('kamai')) {
      if (!canSeeProfit) return profitOnly;
      return [
        `📊 ${analytics.curMonth} Profit Summary:`,
        `• Total Sales (${analytics.curBillsCount} bills): ₹${formatPrice(analytics.curSales)}`,
        `• GST Collected (included in sales): ₹${formatPrice(analytics.curTax)}`,
        `• Recipe Making Cost: ₹${formatPrice(analytics.recipeCost)}`,
        `• Staff Salary & Food/Adv: ₹${formatPrice(analytics.staffExpense)}`,
        ...(analytics.refunds > 0 ? [`• Refunds: ₹${formatPrice(analytics.refunds)}`] : []),
        ...(analytics.dayExpenses > 0 ? [`• Expenses (gas, rent, …): ₹${formatPrice(analytics.dayExpenses)}`] : []),
        ...(analytics.overhead > 0 ? [`• Monthly Fixed Expense: ₹${formatPrice(analytics.overhead)}`] : []),
        `✅ Net Profit: ₹${formatPrice(analytics.netProfit)} (${
          analytics.curRevenue > 0 ? Math.round((analytics.netProfit / analytics.curRevenue) * 100) : 0
        }% net margin)`,
        `(Purchases this month: ₹${formatPrice(analytics.curPurchase)} — reference only, food cost is counted via recipes)`
      ].join('\n');
    }

    // 2. Most profitable item query
    if (q.includes('profitable') || q.includes('best') || q.includes('top') || q.includes('zyada')) {
      if (!canSeeProfit) return profitOnly;
      const ranked = analytics.itemStats
        .filter((i) => i.curQty > 0 || i.hasRecipe)
        .map((i) => {
          const unitProfit = i.hasRecipe ? i.unitPrice - i.makingCost : i.unitPrice * 0.55;
          const totalProfit = unitProfit * Math.max(i.curQty, 1);
          const marginPct = i.unitPrice > 0 ? Math.round((unitProfit / i.unitPrice) * 100) : 0;
          return { ...i, unitProfit, totalProfit, marginPct };
        })
        .sort((a, b) => b.totalProfit - a.totalProfit)
        .slice(0, 4);

      if (ranked.length === 0) {
        return 'Abhi tak is month ke bills ya recipe costs recorded nahi hain. Menu tab mein items ki Recipe Cost set karein ya billing start karein!';
      }

      const lines = ranked.map(
        (r, idx) =>
          `${idx + 1}. ${r.name} — ₹${Math.round(r.unitProfit)}/pc profit (${r.marginPct}% margin${
            r.hasRecipe ? '' : ' est.'
          }) • ${r.curQty} sold`
      );
      return [`🏆 Sabse Profitable Items (${analytics.curMonth}):`, ...lines].join('\n');
    }

    // 3. Why sales dropped vs last month
    if (q.includes('kam') || q.includes('drop') || q.includes('pichhle') || q.includes('last month') || q.includes('sales')) {
      const diff = analytics.curSales - analytics.prevSales;
      const pct =
        analytics.prevSales > 0 ? Math.round((Math.abs(diff) / analytics.prevSales) * 100) : 0;

      const droppedItems = analytics.itemStats
        .filter((i) => i.prevRev > i.curRev && i.prevQty > 0)
        .map((i) => ({
          name: i.name,
          dropAmt: i.prevRev - i.curRev,
          prevQty: i.prevQty,
          curQty: i.curQty
        }))
        .sort((a, b) => b.dropAmt - a.dropAmt)
        .slice(0, 3);

      const header =
        analytics.prevSales === 0
          ? `Pichhle month (${analytics.prevMonth}) ka sales data abhi empty hai. Is month (${analytics.curMonth}) ab tak ₹${formatPrice(analytics.curSales)} (${analytics.curBillsCount} bills) ki sale hui hai.`
          : diff < 0
          ? `📉 ${analytics.prevMonth} (₹${formatPrice(analytics.prevSales)}) ke muqable ${analytics.curMonth} (₹${formatPrice(analytics.curSales)}) mein ₹${formatPrice(Math.abs(diff))} (${pct}%) sales kam hain:`
          : `📈 Good news! ${analytics.curMonth} ki sales (₹${formatPrice(analytics.curSales)}) pichhle month (₹${formatPrice(analytics.prevSales)}) se ₹${formatPrice(diff)} zyada hain!`;

      if (droppedItems.length === 0) return header;

      const itemLines = droppedItems.map(
        (d) => `• ${d.name}: ${d.prevQty} pcs → ${d.curQty} pcs (-₹${formatPrice(d.dropAmt)})`
      );
      return [header, '\nIn items mein sabse zyada kami aayi:', ...itemLines, '\n💡 Tip: In items par combo offer ya WhatsApp status promotion lagayein.'].join('\n');
    }

    // 4. Which item price should be increased
    if (q.includes('price') || q.includes('badha') || q.includes('rate') || q.includes('margin')) {
      if (!canSeeProfit) return profitOnly;
      const lowMarginItems = analytics.itemStats
        .filter((i) => i.hasRecipe && i.unitPrice > 0)
        .map((i) => {
          const margin = ((i.unitPrice - i.makingCost) / i.unitPrice) * 100;
          const suggestedPrice = Math.ceil((i.makingCost / 0.45) / 5) * 5; // Target 55% margin rounded to ₹5
          return { ...i, margin: Math.round(margin), suggestedPrice };
        })
        .filter((i) => i.margin < 50)
        .sort((a, b) => a.margin - b.margin)
        .slice(0, 4);

      if (lowMarginItems.length === 0) {
        const noRecipeCount = analytics.itemStats.filter((i) => !i.hasRecipe).length;
        return noRecipeCount > 0
          ? `Abhi ${noRecipeCount} menu items ki Recipe Cost set nahi hai. Menu tab mein kisi bhi item par "+ Recipe" dabakar ingredients dalein — main turant bata doonga kis item ka price badhana chahiye!`
          : '✅ Aapke saare recipe-linked items 50%+ healthy margin par chal rahe hain! Abhi kisi ka price badhane ki zaroorat nahi hai.';
      }

      const lines = lowMarginItems.map(
        (it) =>
          `• ${it.name}: Sale ₹${it.unitPrice} vs Cost ₹${it.makingCost} (${it.margin}% margin) → Suggested: ₹${Math.max(it.suggestedPrice, it.unitPrice + 10)}`
      );
      return ['💰 In items ka margin kam hai — price badhana chahiye:', ...lines].join('\n');
    }

    // Fallback overview
    return [
      `📌 Mezbaan Live Snapshot (${analytics.curMonth}):`,
      `• Sales: ₹${formatPrice(analytics.curSales)} (${analytics.curBillsCount} bills)`,
      ...(canSeeProfit
        ? [`• Net Profit: ₹${formatPrice(analytics.netProfit)}\n• Partner Share (5%): ₹${formatPrice(analytics.partnerShare5)} (Owner 95%: ₹${formatPrice(analytics.ownerShare95)})`]
        : []),
      `• Active Staff: ${analytics.staffCount}`,
      'Aap pooch sakte hain: "Is month kitna profit hua?", "Sabse profitable item kaunsa hai?", "Pichhle month se sales kyun kam hui?", ya "Kis item ka price badhana chahiye?"'
    ].join('\n');
  };

  const handleAsk = (textToAsk: string) => {
    const trimmed = textToAsk.trim();
    if (!trimmed) return;
    const userMsg: ChatMessage = { id: `u_${Date.now()}`, sender: 'USER', text: trimmed };
    const aiMsg: ChatMessage = {
      id: `a_${Date.now() + 1}`,
      sender: 'AI',
      text: generateAnswer(trimmed)
    };
    setMessages((prev) => [...prev, userMsg, aiMsg]);
    setQuery('');
  };


  const QUICK_PROMPTS = [
    { label: 'Is month kitna profit hua?', icon: IndianRupee },
    { label: 'Sabse profitable item kaunsa hai?', icon: Award },
    { label: 'Pichhle month se sales kyun kam hui?', icon: TrendingUp },
    { label: 'Kis item ka price badhana chahiye?', icon: AlertTriangle }
  ];

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-xs p-0 sm:p-4">
      <div className="bg-white w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl shadow-2xl border border-[#E2E4E8] flex flex-col max-h-[85vh] overflow-hidden animate-in slide-in-from-bottom-4 duration-200">
        {/* Header */}
        <div className="px-4 py-3.5 bg-[#1E1E24] text-white flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-xl bg-[#FF6B35]/20 border border-[#FF6B35]/40 flex items-center justify-center">
              <Sparkles className="w-4 h-4 text-[#FF6B35]" />
            </div>
            <div>
              <h3 className="font-bold text-sm leading-tight">Mezbaan AI Assistant</h3>
              <span className="text-[10px] text-white/70">Profit • Margin • Sales Insights</span>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-xl bg-white/10 text-white/80 hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Messages */}
        <div className="flex-1 overflow-y-auto p-3.5 space-y-2.5 bg-[#F8F9FA]">
          {messages.map((m) => (
            <div
              key={m.id}
              className={`flex ${m.sender === 'USER' ? 'justify-end' : 'justify-start'}`}
            >
              <div
                className={`max-w-[88%] rounded-2xl px-3.5 py-2.5 text-xs whitespace-pre-line leading-relaxed ${
                  m.sender === 'USER'
                    ? 'bg-[#1E1E24] text-white rounded-br-sm font-medium'
                    : 'bg-white text-[#1E1E24] border border-[#E2E4E8] rounded-bl-sm shadow-2xs'
                }`}
              >
                {m.text}
              </div>
            </div>
          ))}
        </div>

        {/* One-tap Question Chips */}
        <div className="px-3 py-2 bg-white border-t border-[#E2E4E8] flex gap-1.5 overflow-x-auto no-scrollbar">
          {QUICK_PROMPTS.map((qp) => {
            const Icon = qp.icon;
            return (
              <button
                key={qp.label}
                type="button"
                onClick={() => handleAsk(qp.label)}
                className="shrink-0 flex items-center gap-1 px-2.5 py-1.5 rounded-full bg-[#F8F9FA] hover:bg-[#FF6B35]/10 border border-[#E2E4E8] hover:border-[#FF6B35]/40 text-[11px] font-semibold text-[#1E1E24] transition-colors"
              >
                <Icon className="w-3 h-3 text-[#FF6B35]" />
                <span>{qp.label}</span>
              </button>
            );
          })}
        </div>

        {/* Input Box */}
        {pendingDraft && (
          <div className="mx-4 mb-2 bg-amber-50 border border-amber-300 rounded-2xl p-3 space-y-2 text-xs shadow-xs">
            <div className="flex items-center justify-between">
              <div className="font-bold text-[#1E1E24]">
                🧾 {pendingDraft.customerName} • <span className="text-[#FF6B35]">{pendingDraft.paymentMode}</span>
              </div>
              <span className="font-extrabold text-[#1E1E24]">₹{formatPrice(pendingDraft.total)}</span>
            </div>
            <div className="space-y-1 max-h-28 overflow-y-auto border-t border-amber-200/70 pt-1.5">
              {pendingDraft.lines.map((l, i) => (
                <div key={i} className="flex justify-between text-[11px] text-[#1E1E24]">
                  <span>{l.menuItem.name} × {l.qty}</span>
                  <span className="font-bold">₹{formatPrice(l.lineTotal)}</span>
                </div>
              ))}
            </div>
            <div className="flex items-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => setPendingDraft(null)}
                className="flex-1 py-2 rounded-xl bg-white border border-[#E2E4E8] font-bold text-[#6B6B75]"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmDraft}
                className="flex-1 py-2 rounded-xl bg-emerald-600 text-white font-bold"
              >
                Confirm & Save
              </button>
            </div>
          </div>
        )}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleAsk(query);
          }}
          className="p-3 bg-white border-t border-[#E2E4E8] flex items-center gap-2"
          style={{ paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom))' }}
        >
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Apna sawal poochein..."
            className="flex-1 px-3.5 py-2.5 bg-[#F8F9FA] border border-[#E2E4E8] rounded-xl text-xs text-[#1E1E24] focus:outline-hidden focus:border-[#1E1E24]"
          />
          <button
            type="submit"
            className="p-2.5 rounded-xl bg-[#FF6B35] text-white hover:bg-[#e85a26] active:scale-95 transition-all shrink-0"
          >
            <Send className="w-4 h-4" />
          </button>
        </form>
      </div>
    </div>
  );
};
