import React, { useState, useMemo } from 'react';
import { BillWithItems, MenuItem, Staff } from '../types';
import { loadPurchaseLedger } from '../utils/dailyPurchase';
import { loadStaffKhata } from '../utils/staffKhata';
import { loadItemRecipes, calculateRecipeCost } from '../utils/recipeCosting';
import { formatPrice } from '../utils/format';
import { parseBillCommand, ParsedBillDraft } from '../utils/aiBillParser';
import { createBillTransaction } from '../data/storage';
import { Sparkles, X, Send, TrendingUp, IndianRupee, AlertTriangle, Award } from 'lucide-react';

interface AiAssistantModalProps {
  isOpen: boolean;
  onClose: () => void;
  bills: BillWithItems[];
  menuItems: MenuItem[];
  staffList: Staff[];
  onBillCreated?: () => void;
}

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
  onBillCreated
}) => {
  const [query, setQuery] = useState('');
  const [pendingDraft, setPendingDraft] = useState<ParsedBillDraft | null>(null);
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
    const purchaseLedger = loadPurchaseLedger();
    const staffKhata = loadStaffKhata();

    let salaryPayments: Array<{ staffId: number; month: string; netPaid: number }> = [];
    try {
      const raw = localStorage.getItem('mezbaan_staff_salary_payments');
      if (raw) salaryPayments = JSON.parse(raw);
    } catch {
      salaryPayments = [];
    }

    // Current & Previous month bills
    const safeBills = Array.isArray(bills) ? bills : [];
    const safeMenu = Array.isArray(menuItems) ? menuItems : [];
    const safeStaff = Array.isArray(staffList) ? staffList : [];
    const safeKhata = Array.isArray(staffKhata) ? staffKhata : [];
    const safeSalPay = Array.isArray(salaryPayments) ? salaryPayments : [];
    const curBills = safeBills.filter((b) => b?.bill && getMonthKey(b.bill.timestamp) === curMonth);
    const prevBills = safeBills.filter((b) => b?.bill && getMonthKey(b.bill.timestamp) === prevMonth);

    const curSales = curBills.reduce((s, b) => s + (Number(b.bill.totalAmount) || 0), 0);
    const prevSales = prevBills.reduce((s, b) => s + (Number(b.bill.totalAmount) || 0), 0);

    // Purchase expense for curMonth
    let curPurchase = 0;
    for (const [dateStr, dayEntries] of Object.entries(purchaseLedger)) {
      if (!dateStr.startsWith(curMonth)) continue;
      for (const entry of Object.values(dayEntries || {})) {
        curPurchase += (Number(entry.qty) || 0) * (Number(entry.rate) || 0);
      }
    }

    // Staff Khata + Salary paid for curMonth
    const curStaffKhata = safeKhata
      .filter((k) => k.dateStr && k.dateStr.startsWith(curMonth))
      .reduce((s, k) => s + (Number(k.amount) || 0), 0);

    const curSalaryPaid = safeSalPay
      .filter((p) => p.month === curMonth)
      .reduce((s, p) => s + (Number(p.netPaid) || 0), 0);

    // Estimated COGS if purchase ledger is empty
    let estimatedRecipeCogs = 0;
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
        if (itemStats[key].hasRecipe) {
          estimatedRecipeCogs += itemStats[key].makingCost * (Number(it.quantity) || 0);
        }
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

    const materialCostUsed = curPurchase > 0 ? curPurchase : estimatedRecipeCogs;
    const totalExpenses = materialCostUsed + curSalaryPaid + curStaffKhata;
    const netProfit = curSales - totalExpenses;

    return {
      curMonth,
      prevMonth,
      curSales,
      prevSales,
      curBillsCount: curBills.length,
      prevBillsCount: prevBills.length,
      curPurchase,
      estimatedRecipeCogs,
      materialCostUsed,
      curStaffKhata,
      curSalaryPaid,
      netProfit,
      partnerShare5: netProfit > 0 ? Math.round(netProfit * 0.05 * 100) / 100 : 0,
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
        estimatedRecipeCogs: 0,
        materialCostUsed: 0,
        curStaffKhata: 0,
        curSalaryPaid: 0,
        netProfit: 0,
        partnerShare5: 0,
        itemStats: [],
        staffCount: 0
      };
    }
  }, [bills, menuItems, staffList]);

  const handleConfirmDraft = () => {
    if (!pendingDraft) return;
    try {
      const cartLines = pendingDraft.lines.map((l) => ({
        menuItem: l.menuItem,
        quantity: l.qty
      }));
      const mode = pendingDraft.paymentMode === 'KHATA' ? 'CASH' : pendingDraft.paymentMode;
      const defaultStaff = staffList[0] || { id: 1, name: 'Admin', pin: '0000', role: 'ADMIN' as const };
      const subtotal = pendingDraft.total;
      createBillTransaction(
        subtotal,
        0,
        0,
        0,
        subtotal,
        mode as any,
        mode === 'CASH' ? subtotal : null,
        mode === 'CASH' ? 0 : null,
        defaultStaff.name,
        cartLines as any,
        pendingDraft.customerName === 'Walk-in' ? undefined : pendingDraft.customerName
      );

      // If KHATA mode, also append a customer khata debit record
      if (pendingDraft.paymentMode === 'KHATA') {
        try {
          const raw = localStorage.getItem('mezbaan_customer_khata_tx');
          const list = raw ? JSON.parse(raw) : [];
          list.unshift({
            id: `ai-${Date.now()}`,
            customerName: pendingDraft.customerName === 'Walk-in' ? 'Customer' : pendingDraft.customerName,
            amount: pendingDraft.total,
            type: 'DEBIT',
            note: pendingDraft.lines.map((l) => `${l.menuItem.name} x${l.qty}`).join(', '),
            date: new Date().toISOString().slice(0, 10),
            createdAt: Date.now()
          });
          localStorage.setItem('mezbaan_customer_khata_tx', JSON.stringify(list));
        } catch {}
      }

      setMessages((prev) => [
        ...prev,
        {
          id: `saved-${Date.now()}`,
          sender: 'AI',
          text: `✅ Bill saved! ${pendingDraft.customerName} — ₹${formatPrice(pendingDraft.total)} (${pendingDraft.paymentMode})${pendingDraft.paymentMode === 'KHATA' ? ' • Customer Khata mein bhi add ho gaya!' : ' • Sales tab mein add ho gaya!'}`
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
    }
  };

  const generateAnswer = (rawQ: string): string => {
    const draft = parseBillCommand(rawQ, menuItems);
    if (draft) {
      setPendingDraft(draft);
      return `🧾 Bill Draft ready hai (${draft.customerName} • ${draft.paymentMode}). Neeche check karke Confirm & Save dabayein!`;
    }
    const q = rawQ.toLowerCase();

    // 1. Profit query
    if (q.includes('profit') || q.includes('munafa') || q.includes('bachat') || q.includes('kamai')) {
      const matLabel =
        analytics.curPurchase > 0
          ? `Raw Material Purchase: ₹${formatPrice(analytics.curPurchase)}`
          : `Est. Recipe Making Cost: ₹${formatPrice(analytics.estimatedRecipeCogs)}`;
      return [
        `📊 ${analytics.curMonth} Profit Summary:`,
        `• Total Sales (${analytics.curBillsCount} bills): ₹${formatPrice(analytics.curSales)}`,
        `• ${matLabel}`,
        `• Staff Salary & Food/Adv: ₹${formatPrice(analytics.curSalaryPaid + analytics.curStaffKhata)}`,
        `✅ Net Profit: ₹${formatPrice(analytics.netProfit)} (${
          analytics.curSales > 0 ? Math.round((analytics.netProfit / analytics.curSales) * 100) : 0
        }% net margin)`
      ].join('\n');
    }

    // 2. Most profitable item query
    if (q.includes('profitable') || q.includes('best') || q.includes('top') || q.includes('zyada')) {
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
      `• Net Profit: ₹${formatPrice(analytics.netProfit)}\n• Partner Share (5%): ₹${formatPrice(analytics.partnerShare5)} (Owner 95%: ₹${formatPrice(Math.max(0, analytics.netProfit - analytics.partnerShare5))})`,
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
