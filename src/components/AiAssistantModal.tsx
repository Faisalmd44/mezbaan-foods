import React, { useState, useMemo, useRef, useEffect } from 'react';
import { BillWithItems, MenuItem, Staff, CartLine, PaymentMode, ReceiptData } from '../types';
import { loadPurchaseLedger } from '../utils/dailyPurchase';
import { loadStaffKhata } from '../utils/staffKhata';
import { loadItemRecipes, calculateRecipeCost } from '../utils/recipeCosting';
import { formatPrice } from '../utils/format';
import { isVoiceBill, parseVoiceBill } from '../voice/parseBill';
import { startListenSession, speechErrorText, type ListenPhase, type ListenSession, type SpeechErrorCode } from '../voice/listenSession';
import { pickSpeechEngine } from '../voice/speechEngine';
import { getVoiceLanguage, type VoiceLanguage } from '../data/devicePrefs';
import { VoiceListenPanel } from './VoiceListenPanel';
import { loadCustomAliases } from '../voice/aliases';
import { draftTotals, fromVoiceDraft, toCartLines, type BillDraft } from '../voice/draft';
import { BillDraftCard } from './BillDraftCard';
import { getGstEnabled, getGstRate } from '../data/storage';
import { recordCustomerKhataSale } from '../khata/khataRevenue';
import { computeProfit, makePeriod } from '../finance/profit';
import { loadMenuNameSources, loadSalaryPayments } from '../finance/sources';
import { sumRupees } from '../finance/money';
import { authController } from '../auth/authController';
import { loadRefunds } from '../refunds/refunds';
import { loadExpenses } from '../expenses/expenses';
import { allowSaleNow } from '../closing/guards';
import { markAfterCloseSale } from '../closing/dailyClosing';
import { Sparkles, Send, TrendingUp, IndianRupee, AlertTriangle, Award, Mic, Settings as SettingsIcon } from 'lucide-react';
import { Button, Input, Modal, cn } from '../ui';
import { FOCUS_RING, PRESS } from '../ui/styles';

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
  /** Phase 7a: open the draft in the normal Billing checkout (dishes pre-filled). */
  onOpenInBilling?: (draft: BillDraft) => void;
}


interface ChatMessage {
  id: string;
  sender: 'USER' | 'AI';
  text: string;
  /** Phase 7b: the user's message came from the mic. */
  voice?: boolean;
}

interface ListenUi {
  phase: ListenPhase;
  language: VoiceLanguage;
  retryReason?: 'language' | 'network';
  partial: string;
  level: number;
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
  onBillCreated,
  onOpenInBilling
}) => {
  const [query, setQuery] = useState('');
  const [pendingDraft, setPendingDraft] = useState<BillDraft | null>(null);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  // Phase 7b: mic. null engine = this device cannot listen (no mic button).
  const engine = useMemo(() => pickSpeechEngine(), []);
  const [listen, setListen] = useState<ListenUi | null>(null);
  const sessionRef = useRef<ListenSession | null>(null);
  const [micBlocked, setMicBlocked] = useState(false);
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
    setSaving(true);
    const draft = pendingDraft;
    try {
      // Phase 4e: a sale after today was closed needs Admin approval and is marked.
      const sale = await allowSaleNow();
      if (!sale.ok) return;
      const totals = draftTotals(draft, getGstEnabled(), getGstRate());
      const hasName = Boolean(draft.customerName);
      const cartLines: CartLine[] = toCartLines(draft);

      if (draft.payment === 'KHATA') {
        // Same as POS "Customer Khata": an UDHAAR entry, no cash bill.
        if (!hasName) {
          setMessages((prev) => [
            ...prev,
            { id: `ask-${Date.now()}`, sender: 'AI', text: '❓ Khata ke liye customer ka naam batayein, jaise: "Rahman ke khata mein 2 zinger burger".' }
          ]);
          return;
        }
        const r = recordCustomerKhataSale({
          customerName: draft.customerName!,
          totals: { subtotal: totals.subtotal, taxRate: totals.taxRate, taxAmount: totals.taxAmount, discountAmount: totals.discountAmount, total: totals.total },
          cartLines,
          staffName: currentStaffName || staffList[0]?.name || 'Admin',
          createOrder: createOrderTransaction
        });
        if (sale.afterClose && r.billNumber) markAfterCloseSale(sale.dateKey, r.billNumber);
      } else {
        // Same path as POS checkout: saves the bill, deducts stock, syncs to Google Sheet.
        const receipt = createOrderTransaction(
          totals.subtotal,
          totals.taxRate,
          totals.taxAmount,
          totals.discountAmount,
          totals.total,
          draft.payment,
          draft.payment === 'CASH' ? totals.total : null,
          draft.payment === 'CASH' ? 0 : null,
          currentStaffName || staffList[0]?.name || 'Admin',
          cartLines,
          hasName ? draft.customerName! : undefined
        );
        if (sale.afterClose) markAfterCloseSale(sale.dateKey, receipt.billNumber);
      }

      setMessages((prev) => [
        ...prev,
        {
          id: `saved-${Date.now()}`,
          sender: 'AI',
          text: `✅ Bill saved! ${draft.customerName ?? 'Walk-in'} — ₹${formatPrice(totals.total)} (${draft.payment})${draft.payment === 'KHATA' ? ' • Customer Khata mein add ho gaya!' : ' • Sales tab mein add ho gaya!'}`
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
      setSaving(false);
    }
  };

  /** `texts` = what was typed, or every guess of what was said (best first). */
  const generateAnswer = (texts: string[], fromVoice = false): string => {
    // Phase 7a: parser v2 (Hindi script, Hinglish, English; voice names).
    const rawQ = texts[0] ?? '';
    const parsed = parseVoiceBill(texts, menuItems, loadCustomAliases());
    // Phase 7b: spoken dish names count as a bill even without "bill"/a number.
    const isBill = parsed && (fromVoice ? isVoiceBill(parsed) : parsed.billIntent);
    if (parsed && isBill && (parsed.lines.length > 0 || parsed.unknown.length > 0)) {
      const draft = fromVoiceDraft(parsed);
      setPendingDraft(draft);
      const unsure = draft.lines.filter((l) => l.uncertain).length;
      return draft.lines.length === 0
        ? '🧾 Koi dish samajh nahi aayi. Neeche shabd par tap karke dish chunein, ya dobara bolein.'
        : `🧾 Bill draft ready hai (${draft.customerName ?? 'Walk-in'} • ${draft.payment}).${unsure ? ` ${unsure} line check karein.` : ''} "Open in Billing" ya "Confirm & save" dabayein.`;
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
      text: generateAnswer([trimmed])
    };
    setMessages((prev) => [...prev, userMsg, aiMsg]);
    setQuery('');
  };

  // ---------- Phase 7b: mic ----------

  const handleHeard = (alternatives: string[]) => {
    const answer = generateAnswer(alternatives, true);
    setMessages((prev) => [
      ...prev,
      { id: `v_${Date.now()}`, sender: 'USER', text: alternatives[0], voice: true },
      { id: `a_${Date.now() + 1}`, sender: 'AI', text: answer }
    ]);
  };

  const showSpeechError = (error: SpeechErrorCode) => {
    if (error === 'permission-blocked') setMicBlocked(true);
    const text = speechErrorText(error);
    if (text) setMessages((prev) => [...prev, { id: `m_${Date.now()}`, sender: 'AI', text }]);
  };

  const startMic = () => {
    if (!engine || sessionRef.current) return;
    setMicBlocked(false);
    const language = getVoiceLanguage();
    setListen({ phase: 'checking', language, partial: '', level: 0 });
    const session = startListenSession(engine, language, {
      onPhase: (phase, info) =>
        setListen((cur) =>
          cur && {
            ...cur,
            phase,
            language: info?.language ?? cur.language,
            retryReason: phase === 'retrying' ? info?.reason : cur.retryReason,
            // A retry means "speak again": clear the old words.
            partial: phase === 'retrying' ? '' : cur.partial
          }
        ),
      onPartial: (text) => setListen((cur) => cur && { ...cur, partial: text }),
      onLevel: (level) => setListen((cur) => cur && { ...cur, level })
    });
    sessionRef.current = session;
    session.result.then((out) => {
      if (sessionRef.current !== session) return;
      sessionRef.current = null;
      setListen(null);
      if (out.ok) handleHeard(out.alternatives);
      else showSpeechError(out.error);
    });
  };

  // Closing the window (or leaving the screen) switches the mic off.
  useEffect(() => {
    if (isOpen) return;
    sessionRef.current?.cancel();
    sessionRef.current = null;
    setListen(null);
  }, [isOpen]);
  useEffect(() => () => sessionRef.current?.cancel(), []);


  // Keep the newest message in view.
  const endRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'end' });
  }, [messages.length]);

  const QUICK_PROMPTS = [
    { label: 'Is month kitna profit hua?', icon: IndianRupee },
    { label: 'Sabse profitable item kaunsa hai?', icon: Award },
    { label: 'Pichhle month se sales kyun kam hui?', icon: TrendingUp },
    { label: 'Kis item ka price badhana chahiye?', icon: AlertTriangle }
  ];

  if (!isOpen) return null;

  return (
    <Modal
      open
      size="md"
      onClose={onClose}
      title={
        <span className="flex items-center gap-2">
          <span className="flex h-8 w-8 items-center justify-center rounded-control bg-brand-soft text-brand-text">
            <Sparkles className="h-4 w-4" />
          </span>
          Mezbaan AI assistant
        </span>
      }
      description={
        engine
          ? 'Profit, margins and sales from your own data. Tap the mic or type to make a bill: “Rahul ka bill banao 2 zinger burger”.'
          : 'Profit, margins and sales from your own data. Can also make a bill: “Rahul ka bill banao 2 zinger burger”.'
      }
      className="sm:max-h-[85dvh]"
      footer={
        <div className="w-full space-y-3">
          {listen ? (
            <VoiceListenPanel
              phase={listen.phase}
              language={listen.language}
              retryReason={listen.retryReason}
              partial={listen.partial}
              level={listen.level}
              onDone={() => sessionRef.current?.stop()}
              onCancel={() => sessionRef.current?.cancel()}
            />
          ) : (
          <>
          {/* One-tap questions */}
          <div className="no-scrollbar -mx-1 flex gap-2 overflow-x-auto px-1">
            {QUICK_PROMPTS.map((qp) => {
              const Icon = qp.icon;
              return (
                <button
                  key={qp.label}
                  type="button"
                  onClick={() => handleAsk(qp.label)}
                  className={cn(
                    'inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-full border border-line bg-surface px-3.5 text-[13px] font-medium text-ink hover:border-brand/40 hover:bg-brand-soft',
                    FOCUS_RING,
                    PRESS
                  )}
                >
                  <Icon className="h-4 w-4 text-brand" />
                  {qp.label}
                </button>
              );
            })}
          </div>

          {pendingDraft && (
            <div className="max-h-[50dvh] overflow-y-auto">
              <BillDraftCard
                draft={pendingDraft}
                menu={menuItems}
                onChange={setPendingDraft}
                onCancel={() => setPendingDraft(null)}
                saving={saving}
                onSave={handleConfirmDraft}
                onOpenInBilling={() => {
                  if (!onOpenInBilling) return;
                  onOpenInBilling(pendingDraft);
                  setPendingDraft(null);
                }}
              />
            </div>
          )}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleAsk(query);
            }}
            className="flex items-center gap-2"
          >
            <Input
              type="text"
              aria-label="Ask a question"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Apna sawal poochein…"
              wrapperClassName="flex-1 space-y-0"
              className="bg-surface-2"
              enterKeyHint="send"
            />
            {engine && !query.trim() ? (
              // Empty box: the button is the mic (Phase 7b). Typing turns it back into Send.
              <Button type="button" size="icon" aria-label="Speak a bill or question" onClick={startMic}>
                <Mic className="h-5 w-5" />
              </Button>
            ) : (
              <Button type="submit" size="icon" aria-label="Send" disabled={!query.trim()}>
                <Send className="h-4 w-4" />
              </Button>
            )}
          </form>
          {micBlocked && engine?.openSettings && (
            <Button variant="secondary" fullWidth onClick={() => engine.openSettings?.()}>
              <SettingsIcon className="h-4 w-4" />
              Open phone settings to allow the mic
            </Button>
          )}
          </>
          )}
        </div>
      }
    >
      <div className="space-y-2.5" aria-live="polite">
        {messages.map((m) => (
          <div key={m.id} className={cn('flex', m.sender === 'USER' ? 'justify-end' : 'justify-start')}>
            <div
              className={cn(
                'max-w-[88%] whitespace-pre-line rounded-card px-3.5 py-2.5 text-[13px] leading-relaxed tabular-nums',
                m.sender === 'USER' ? 'rounded-br-md bg-ink font-medium text-surface' : 'rounded-bl-md border border-line bg-surface-2 text-ink'
              )}
            >
              {m.voice && <Mic className="mr-1 inline h-3.5 w-3.5 align-[-2px] opacity-70" aria-label="Spoken" />}
              {m.text}
            </div>
          </div>
        ))}
        <div ref={endRef} />
      </div>
    </Modal>
  );
};
