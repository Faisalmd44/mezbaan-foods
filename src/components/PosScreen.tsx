import { loadCustomerKhata } from '../utils/customerKhata';
import { recordCustomerKhataSale, recordStaffFoodSale } from '../khata/khataRevenue';
import { allowSaleNow } from '../closing/guards';
import { markAfterCloseSale } from '../closing/dailyClosing';
import React, { useState, useMemo, useEffect } from 'react';
import { Category, MenuItem, CartLine, PaymentMode, ViewMode, Staff, ReceiptData } from '../types';
import { formatPrice } from '../utils/format';
import { FoodItemImage } from './FoodItemImage';
import { getGstEnabled, saveGstEnabled, getGstRate } from '../data/storage';
import { computeBillTotals } from '../finance/billTotals';
import {
  addOne,
  removeOne,
  cartLinesOf,
  itemCount,
  parseCash,
  changeDue as computeChangeDue,
  canPlaceOrder as computeCanPlaceOrder,
  quickCashOptions as computeQuickCash,
  PAYMENT_MODES,
  PAYMENT_LABEL,
  DISCOUNT_PRESETS,
  type Cart
} from '../pos/cart';
import { Badge, Button, Chip, EmptyState, Input, Modal, Switch, cn } from '../ui';
import { cardClass, inputClass, FOCUS_RING, PRESS } from '../ui/styles';
import { BOTTOM_NAV_HEIGHT_PX } from './Navigation';
import {
  Search,
  LayoutGrid,
  List,
  Plus,
  Minus,
  ShoppingBag,
  Trash2,
  UtensilsCrossed,
  ArrowRight,
  Banknote,
  Smartphone,
  CreditCard,
  BookUser,
  Users,
  CheckCircle2,
  X
} from 'lucide-react';

/** Phase 7a: dishes from the AI assistant, opened in the normal checkout. */
export interface BillingPrefill {
  /** Changes for every new hand-over, so the same draft is applied once. */
  token: number;
  lines: CartLine[];
  customerName: string | null;
  payment: 'CASH' | 'UPI' | 'KHATA';
}

interface PosScreenProps {
  prefill?: BillingPrefill | null;
  onPrefillUsed?: () => void;
  categories: Category[];
  menuItems: MenuItem[];
  staffList: Staff[];
  currentStaff: Staff;
  onOrderPlaced: (receipt: ReceiptData) => void;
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
}

const rupees = (n: number) => `₹${formatPrice(n)}`;

const MODE_ICON: Record<PaymentMode, React.FC<{ className?: string }>> = {
  CASH: Banknote,
  UPI: Smartphone,
  OTHER: CreditCard,
  CUSTOMER_KHATA: BookUser,
  STAFF_KHATA: Users
};

const LOW_STOCK_AT = 5;

/**
 * Billing (Phase 6b redesign). Same rules as before: totals come from
 * computeBillTotals, cart rules from src/pos/cart.ts, and every sale goes
 * through createOrderTransaction / the khata recorders with the closed-day
 * check. Only the layout changed: tap a dish to add it, review lines in the
 * checkout sheet on phones, and one large Charge button.
 */
export const PosScreen: React.FC<PosScreenProps> = ({
  prefill,
  onPrefillUsed,
  categories,
  menuItems,
  staffList,
  currentStaff,
  onOrderPlaced,
  createOrderTransaction
}) => {
  const [selectedCategoryId, setSelectedCategoryId] = useState<number | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [viewMode, setViewMode] = useState<ViewMode>('GRID');
  const [cart, setCart] = useState<Cart>({});
  const [discountPercent, setDiscountPercent] = useState<number>(0);
  const [discountFlatText, setDiscountFlatText] = useState<string>("");
  const [customerName, setCustomerName] = useState<string>("");
  const [isCheckoutOpen, setIsCheckoutOpen] = useState(false);
  const [paymentMode, setPaymentMode] = useState<PaymentMode>('CASH');
  const [khataStaffId, setKhataStaffId] = useState<number>(() => staffList[0]?.id || 1);
  const [khataToast, setKhataToast] = useState<string | null>(null);
  const [custKhataName, setCustKhataName] = useState<string>('');
  const [custKhataPhone, setCustKhataPhone] = useState<string>('');
  const [khataNameError, setKhataNameError] = useState<string | null>(null);
  const [cashReceivedText, setCashReceivedText] = useState('');
  const [isProcessing, setIsProcessing] = useState(false);

  // Flexible GST Toggle (persisted across sessions) and editable GST rate
  const [applyGst, setApplyGst] = useState<boolean>(() => getGstEnabled());
  const [gstRate, setGstRate] = useState<number>(() => getGstRate());

  useEffect(() => {
    const handleSyncGst = () => {
      setApplyGst(getGstEnabled());
      setGstRate(getGstRate());
    };

    window.addEventListener('storage', handleSyncGst);
    window.addEventListener('mezban_gst_rate_changed', handleSyncGst);
    window.addEventListener('mezban_gst_enabled_changed', handleSyncGst);

    return () => {
      window.removeEventListener('storage', handleSyncGst);
      window.removeEventListener('mezban_gst_rate_changed', handleSyncGst);
      window.removeEventListener('mezban_gst_enabled_changed', handleSyncGst);
    };
  }, []);

  // Phase 7a: a draft from the AI assistant is added to the cart (anything
  // already in the cart stays) and the checkout opens for the normal steps.
  useEffect(() => {
    if (!prefill || prefill.lines.length === 0) return;
    setCart((prev) => {
      const next: Cart = { ...prev };
      for (const l of prefill.lines) {
        const have = next[l.itemId];
        const quantity = (have?.quantity ?? 0) + l.quantity;
        next[l.itemId] = { ...l, quantity, unitPrice: have?.unitPrice ?? l.unitPrice, lineTotal: quantity * (have?.unitPrice ?? l.unitPrice) };
      }
      return next;
    });
    if (prefill.payment === 'KHATA') {
      setPaymentMode('CUSTOMER_KHATA');
      if (prefill.customerName) setCustKhataName(prefill.customerName);
    } else {
      setPaymentMode(prefill.payment);
      if (prefill.customerName) setCustomerName(prefill.customerName);
    }
    setCashReceivedText('');
    setApplyGst(getGstEnabled());
    setGstRate(getGstRate());
    setKhataNameError(null);
    setIsCheckoutOpen(true);
    onPrefillUsed?.();
    // Only when a new draft arrives.
  }, [prefill?.token]);

  const handleOpenCheckout = () => {
    setApplyGst(getGstEnabled());
    setGstRate(getGstRate());
    setKhataNameError(null);
    setIsCheckoutOpen(true);
  };

  const handleToggleGst = (enabled: boolean) => {
    setApplyGst(enabled);
    saveGstEnabled(enabled);
  };

  // Filtered menu items
  const filteredItems = useMemo(() => {
    let items = menuItems;
    if (selectedCategoryId !== null) {
      items = items.filter(item => item.categoryId === selectedCategoryId);
    }
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase().trim();
      items = items.filter(item => item.name.toLowerCase().includes(q));
    }
    return items;
  }, [menuItems, selectedCategoryId, searchQuery]);

  const cartLines = useMemo(() => cartLinesOf(cart), [cart]);
  const cartItemCount = useMemo(() => itemCount(cartLines), [cartLines]);

  // Same rules as before (flat discount wins over %, GST on the discounted amount),
  // rounded to the paisa so stored amounts equal printed amounts.
  const { subtotal, discountAmount, taxRate, taxAmount, total } = useMemo(
    () =>
      computeBillTotals({
        lineTotals: cartLines.map((line) => line.lineTotal),
        discountPercent,
        discountFlat: parseFloat(discountFlatText),
        gstEnabled: applyGst,
        gstRate
      }),
    [cartLines, discountPercent, discountFlatText, applyGst, gstRate]
  );

  const cashReceived = parseCash(cashReceivedText);
  const changeDue = computeChangeDue(paymentMode, cashReceived, total);
  const canPlaceOrder = computeCanPlaceOrder(cartLines.length, paymentMode, cashReceived, total);
  const quickCashOptions = useMemo(() => computeQuickCash(total), [total]);
  const cashShort = paymentMode === 'CASH' && cashReceived !== null && cashReceived < total ? total - cashReceived : 0;

  // Cart Handlers
  const handleIncrementItem = (item: Pick<MenuItem, 'id' | 'name' | 'price' | 'isVeg' | 'isAvailable'>) => {
    setCart((prev) => addOne(prev, item));
  };

  const handleDecrementItem = (itemId: number) => {
    setCart((prev) => removeOne(prev, itemId));
  };

  const handleClearCart = () => {
    setCart({});
    setDiscountPercent(0);
    setDiscountFlatText("");
    setCustomerName("");
    setCashReceivedText('');
    setPaymentMode('CASH');
  };

  const showToast = (text: string) => {
    setKhataToast(text);
    setTimeout(() => setKhataToast(null), 3500);
  };

  const handlePlaceOrder = async () => {
    if (!canPlaceOrder || isProcessing) return;
    if (paymentMode === 'CUSTOMER_KHATA' && !(custKhataName.trim() || customerName.trim())) {
      setKhataNameError('Enter the customer name for udhaar / khata');
      return;
    }
    // Phase 4e: selling after today was closed needs Admin approval and is marked.
    const sale = await allowSaleNow();
    if (!sale.ok) return;
    const markIfAfterClose = (billNumber?: string) => {
      if (sale.afterClose && billNumber) markAfterCloseSale(sale.dateKey, billNumber);
    };
    if (paymentMode === 'CUSTOMER_KHATA') {
      const cName = (custKhataName.trim() || customerName.trim());
      // Phase 4a: a khata sale is a bill (revenue + recipe cost) linked to the udhaar entry.
      const r = recordCustomerKhataSale({
        customerName: cName,
        phone: custKhataPhone,
        totals: { subtotal, taxRate, taxAmount, discountAmount, total },
        cartLines,
        staffName: currentStaff.name,
        createOrder: createOrderTransaction
      });
      markIfAfterClose(r.billNumber);
      handleClearCart();
      setCustKhataName('');
      setCustKhataPhone('');
      setIsCheckoutOpen(false);
      showToast(`${rupees(total)} udhaar added to ${cName}'s khata`);
      return;
    }
    if (paymentMode === 'STAFF_KHATA') {
      const targetStaff = staffList.find((s) => s.id === Number(khataStaffId)) || staffList[0];
      if (!targetStaff) return;
      const r = recordStaffFoodSale({
        staffId: targetStaff.id,
        staffMemberName: targetStaff.name,
        totals: { subtotal, taxRate, taxAmount, discountAmount, total },
        cartLines,
        staffName: currentStaff.name,
        createOrder: createOrderTransaction
      });
      markIfAfterClose(r.billNumber);
      handleClearCart();
      setIsCheckoutOpen(false);
      showToast(`${rupees(total)} food added to ${targetStaff.name}'s khata`);
      return;
    }
    setIsProcessing(true);
    try {
      const receipt = createOrderTransaction(
        subtotal,
        taxRate,
        taxAmount,
        discountAmount,
        total,
        paymentMode,
        cashReceived,
        changeDue,
        currentStaff.name,
        cartLines,
        customerName
      );
      markIfAfterClose(receipt.billNumber);
      handleClearCart();
      setIsCheckoutOpen(false);
      onOrderPlaced(receipt);
    } finally {
      setIsProcessing(false);
    }
  };

  const selectMode = (mode: PaymentMode) => {
    setPaymentMode(mode);
    setKhataNameError(null);
    if (mode !== 'CASH') setCashReceivedText('');
  };

  const isKhata = paymentMode === 'CUSTOMER_KHATA' || paymentMode === 'STAFF_KHATA';
  const chargeLabel = isKhata ? `Add ${rupees(total)} to khata` : `Charge ${rupees(total)}`;

  // ------------------------------------------------------------ pieces

  const lineStepper = (line: CartLine) => (
    <div className="flex items-center rounded-full border border-line bg-surface">
      <button
        type="button"
        onClick={() => handleDecrementItem(line.itemId)}
        aria-label={`Remove one ${line.name}`}
        className={cn('flex h-11 w-11 items-center justify-center rounded-full text-ink hover:bg-surface-2', FOCUS_RING)}
      >
        {line.quantity === 1 ? <Trash2 className="h-4 w-4 text-danger" /> : <Minus className="h-4 w-4" />}
      </button>
      <span className="min-w-6 text-center text-sm font-bold tabular-nums text-ink" aria-label={`${line.quantity} in bill`}>
        {line.quantity}
      </span>
      <button
        type="button"
        onClick={() =>
          handleIncrementItem({ id: line.itemId, name: line.name, price: line.unitPrice, isVeg: line.isVeg, isAvailable: true })
        }
        aria-label={`Add one ${line.name}`}
        className={cn('flex h-11 w-11 items-center justify-center rounded-full text-ink hover:bg-surface-2', FOCUS_RING)}
      >
        <Plus className="h-4 w-4" />
      </button>
    </div>
  );

  const orderLines = (
    <ul className="divide-y divide-line">
      {cartLines.map((line) => (
        <li key={line.itemId} className="flex items-center gap-3 py-2">
          <div className="min-w-0 flex-1">
            <p className="line-clamp-2 text-sm font-semibold leading-5 text-ink">{line.name}</p>
            <p className="text-[12px] tabular-nums text-muted">
              {rupees(line.unitPrice)} × {line.quantity}
            </p>
          </div>
          <span className="w-20 text-right text-sm font-semibold tabular-nums text-ink">{rupees(line.lineTotal)}</span>
          {lineStepper(line)}
        </li>
      ))}
    </ul>
  );

  const discountChips = (
    <div className="flex items-center justify-between gap-3">
      <span className="text-[13px] font-medium text-muted">Discount</span>
      <div className="flex gap-1.5">
        {DISCOUNT_PRESETS.map((pct) => (
          <Chip
            key={pct}
            selected={discountPercent === pct && !discountFlatText}
            onClick={() => {
              setDiscountPercent(pct);
              setDiscountFlatText('');
            }}
            className="px-3.5 tabular-nums"
          >
            {pct}%
          </Chip>
        ))}
      </div>
    </div>
  );

  const gstRow = (
    <div className="flex items-center justify-between gap-3">
      <div className="min-w-0">
        <p className="text-[13px] font-medium text-ink">GST {gstRate}%</p>
        <p className="text-[12px] text-muted">{applyGst ? 'Added to the total' : 'Not added'}</p>
      </div>
      <Switch checked={applyGst} onChange={handleToggleGst} label={applyGst ? `Turn off ${gstRate}% GST` : `Turn on ${gstRate}% GST`} />
    </div>
  );

  const totalsBlock = (
    <dl className="space-y-1.5 text-[13px] tabular-nums">
      <div className="flex justify-between text-muted">
        <dt>Subtotal ({cartItemCount} {cartItemCount === 1 ? 'item' : 'items'})</dt>
        <dd className="font-medium text-ink">{rupees(subtotal)}</dd>
      </div>
      {discountAmount > 0 && (
        <div className="flex justify-between text-success">
          <dt>Discount</dt>
          <dd className="font-medium">−{rupees(discountAmount)}</dd>
        </div>
      )}
      <div className="flex justify-between text-muted">
        <dt>GST ({taxRate}%)</dt>
        <dd className={cn('font-medium', applyGst ? 'text-ink' : 'text-faint')}>{rupees(taxAmount)}</dd>
      </div>
      <div className="flex items-baseline justify-between border-t border-line pt-2.5">
        <dt className="text-sm font-semibold text-ink">Total</dt>
        <dd className="text-[22px] font-bold tracking-tight text-ink">{rupees(total)}</dd>
      </div>
    </dl>
  );

  const availabilityBadge = (item: MenuItem) =>
    !item.isAvailable ? (
      <Badge tone="danger" size="sm">Out of stock</Badge>
    ) : item.stockQuantity !== undefined && item.stockQuantity <= LOW_STOCK_AT ? (
      <Badge tone="warning" size="sm">{item.stockQuantity} left</Badge>
    ) : null;

  const itemLabel = (item: MenuItem, qty: number) =>
    `${item.name}, ${rupees(item.price)}${!item.isAvailable ? ', out of stock' : ''}${qty ? `, ${qty} in bill` : ''}`;

  // ------------------------------------------------------------ layout

  return (
    <div
      // Fixed height (not flex-1): the page column is taller than the screen, and the
      // bill bar must sit just above the bottom tabs.
      className="flex flex-none overflow-hidden bg-canvas"
      style={{ height: `calc(100dvh - 57px - ${BOTTOM_NAV_HEIGHT_PX}px - env(safe-area-inset-top, 0px) - env(safe-area-inset-bottom, 0px))` }}
    >
      {/* MENU */}
      <div className="relative flex min-w-0 flex-1 flex-col overflow-hidden">
        {/* Search + view */}
        <div className="flex items-center gap-2 border-b border-line bg-surface px-3 py-2.5 sm:px-4">
          <Input
            type="text"
            inputMode="search"
            enterKeyHint="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search dishes"
            aria-label="Search dishes"
            prefix={<Search />}
            suffix={
              searchQuery ? (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="Clear search"
                  className="pointer-events-auto -mr-2 flex h-9 w-9 items-center justify-center rounded-full text-muted hover:text-ink"
                >
                  <X className="h-4 w-4" />
                </button>
              ) : undefined
            }
            wrapperClassName="min-w-0 flex-1 space-y-0"
            className="bg-surface-2"
          />
          <div className="flex shrink-0 rounded-control border border-line bg-surface-2 p-0.5" role="group" aria-label="Menu layout">
            {([
              ['GRID', LayoutGrid, 'Grid view'],
              ['LIST', List, 'List view']
            ] as const).map(([mode, Icon, label]) => (
              <button
                key={mode}
                type="button"
                onClick={() => setViewMode(mode)}
                aria-label={label}
                aria-pressed={viewMode === mode}
                className={cn(
                  'flex h-10 w-10 items-center justify-center rounded-[10px]',
                  FOCUS_RING,
                  viewMode === mode ? 'bg-surface text-ink shadow-sm' : 'text-muted hover:text-ink'
                )}
              >
                <Icon className="h-4 w-4" />
              </button>
            ))}
          </div>
        </div>

        {/* Categories */}
        <div className="no-scrollbar flex gap-2 overflow-x-auto border-b border-line bg-surface px-3 py-2 sm:px-4" role="group" aria-label="Categories">
          <Chip selected={selectedCategoryId === null} onClick={() => setSelectedCategoryId(null)}>
            All
          </Chip>
          {categories.map((cat) => (
            <Chip key={cat.id} selected={selectedCategoryId === cat.id} onClick={() => setSelectedCategoryId(cat.id)}>
              {cat.name}
            </Chip>
          ))}
        </div>

        {khataToast && (
          <div
            role="status"
            className="mx-3 mt-3 flex items-center gap-3 rounded-card border border-success/25 bg-success-soft px-4 py-2 sm:mx-4"
          >
            <CheckCircle2 className="h-5 w-5 shrink-0 text-success" aria-hidden="true" />
            <p className="min-w-0 flex-1 py-1.5 text-sm font-semibold text-ink">{khataToast}</p>
            <Button variant="ghost" size="icon" aria-label="Dismiss" onClick={() => setKhataToast(null)} className="-mr-2">
              <X className="h-4 w-4" />
            </Button>
          </div>
        )}

        {/* Items */}
        <div className={cn('flex-1 overflow-y-auto p-3 sm:p-4', cartItemCount > 0 ? 'pb-28 lg:pb-4' : 'pb-6')}>
          {filteredItems.length === 0 ? (
            <EmptyState
              icon={<UtensilsCrossed />}
              title="No dishes found"
              description={searchQuery ? `Nothing matches “${searchQuery.trim()}”.` : 'This category has no dishes yet.'}
              action={
                searchQuery || selectedCategoryId !== null ? (
                  <Button
                    variant="secondary"
                    onClick={() => {
                      setSearchQuery('');
                      setSelectedCategoryId(null);
                    }}
                  >
                    Show all dishes
                  </Button>
                ) : undefined
              }
            />
          ) : viewMode === 'GRID' ? (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4">
              {filteredItems.map((item) => {
                const qty = cart[item.id]?.quantity || 0;
                return (
                  <div key={item.id} className="relative">
                    <button
                      type="button"
                      onClick={() => handleIncrementItem(item)}
                      disabled={!item.isAvailable}
                      aria-label={itemLabel(item, qty)}
                      className={cn(
                        cardClass({ padding: 'none', interactive: true }),
                        'flex h-full flex-col overflow-hidden',
                        qty > 0 && 'border-brand ring-1 ring-brand hover:border-brand',
                        !item.isAvailable && 'opacity-50 grayscale'
                      )}
                    >
                      <FoodItemImage
                        name={item.name}
                        isVeg={item.isVeg}
                        categoryId={item.categoryId}
                        imageUrl={item.imageUrl}
                        aspectRatio="banner"
                        className="w-full border-line"
                      />
                      <div className="flex flex-1 flex-col justify-between gap-1.5 p-3">
                        <span className="line-clamp-2 text-sm font-semibold leading-5 text-ink">{item.name}</span>
                        <span className="text-[15px] font-bold tabular-nums text-ink">{rupees(item.price)}</span>
                      </div>
                    </button>
                    <div className="pointer-events-none absolute left-2 top-2">{availabilityBadge(item)}</div>
                    {qty > 0 && (
                      <div className="absolute right-2 top-2 flex items-center rounded-full bg-ink text-surface shadow-pop">
                        <button
                          type="button"
                          onClick={() => handleDecrementItem(item.id)}
                          aria-label={`Remove one ${item.name}`}
                          className={cn('flex h-11 w-11 items-center justify-center rounded-full', FOCUS_RING, PRESS)}
                        >
                          <Minus className="h-4 w-4" />
                        </button>
                        <span className="pr-4 text-sm font-bold tabular-nums">{qty}</span>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          ) : (
            <ul className="space-y-2">
              {filteredItems.map((item) => {
                const qty = cart[item.id]?.quantity || 0;
                const line = cart[item.id];
                return (
                  <li
                    key={item.id}
                    className={cn(
                      cardClass({ padding: 'none' }),
                      'flex items-center gap-2 pr-2',
                      qty > 0 && 'border-brand ring-1 ring-brand',
                      !item.isAvailable && 'opacity-50 grayscale'
                    )}
                  >
                    <button
                      type="button"
                      onClick={() => handleIncrementItem(item)}
                      disabled={!item.isAvailable}
                      aria-label={itemLabel(item, qty)}
                      className={cn('flex min-h-[64px] min-w-0 flex-1 items-center gap-3 rounded-card p-2.5 text-left', FOCUS_RING)}
                    >
                      <FoodItemImage
                        name={item.name}
                        isVeg={item.isVeg}
                        categoryId={item.categoryId}
                        imageUrl={item.imageUrl}
                        aspectRatio="thumb"
                        className="shrink-0 rounded-control border-line"
                      />
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-2">
                          <span className="truncate text-sm font-semibold text-ink">{item.name}</span>
                          {availabilityBadge(item)}
                        </span>
                        <span className="block text-sm font-bold tabular-nums text-ink">{rupees(item.price)}</span>
                      </span>
                    </button>
                    {item.isAvailable &&
                      (line ? (
                        lineStepper(line)
                      ) : (
                        <Button
                          variant="secondary"
                          aria-label={`Add ${item.name}`}
                          leftIcon={<Plus className="h-4 w-4" />}
                          onClick={() => handleIncrementItem(item)}
                        >
                          Add
                        </Button>
                      ))}
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {/* Phone / tablet: bill bar above the bottom tabs */}
        {cartItemCount > 0 && (
          <div className="pointer-events-none absolute inset-x-0 bottom-0 z-20 px-3 pb-3 sm:px-4 lg:hidden">
            <button
              type="button"
              onClick={handleOpenCheckout}
              className={cn(
                'pointer-events-auto mx-auto flex min-h-[60px] w-full max-w-lg items-center gap-3 rounded-card bg-ink py-2 pl-4 pr-2 text-left text-surface shadow-pop',
                FOCUS_RING,
                PRESS
              )}
            >
              <span className="flex h-9 min-w-9 items-center justify-center rounded-full bg-brand px-2 text-sm font-bold tabular-nums text-white">
                {cartItemCount}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[12px] opacity-70">{cartItemCount === 1 ? '1 item' : `${cartItemCount} items`}</span>
                <span className="block text-[17px] font-bold tabular-nums">{rupees(total)}</span>
              </span>
              <span className="flex h-11 items-center gap-1.5 rounded-control bg-brand-fill px-4 text-sm font-semibold text-on-brand">
                Checkout <ArrowRight className="h-4 w-4" />
              </span>
            </button>
          </div>
        )}
      </div>

      {/* Large screens: bill panel on the right */}
      <aside className="hidden w-[380px] shrink-0 flex-col border-l border-line bg-surface lg:flex" aria-label="Current bill">
        <div className="flex min-h-[60px] items-center justify-between gap-2 border-b border-line px-4">
          <div className="flex items-center gap-2">
            <ShoppingBag className="h-5 w-5 text-ink" />
            <h3 className="text-[15px] font-semibold text-ink">Current bill</h3>
            {cartItemCount > 0 && (
              <Badge tone="brand" size="sm">
                {cartItemCount}
              </Badge>
            )}
          </div>
          {cartItemCount > 0 && (
            <Button variant="ghost" className="-mr-2 text-danger" leftIcon={<Trash2 className="h-4 w-4" />} onClick={handleClearCart}>
              Clear
            </Button>
          )}
        </div>

        <div className="flex-1 overflow-y-auto px-4">
          {cartLines.length === 0 ? (
            <EmptyState icon={<ShoppingBag />} title="Bill is empty" description="Tap dishes on the left to add them." className="h-full justify-center" />
          ) : (
            orderLines
          )}
        </div>

        {cartLines.length > 0 && (
          <div className="space-y-3 border-t border-line p-4">
            {discountChips}
            {gstRow}
            {totalsBlock}
            <Button size="xl" fullWidth onClick={handleOpenCheckout} rightIcon={<ArrowRight className="h-5 w-5" />}>
              Checkout · {rupees(total)}
            </Button>
          </div>
        )}
      </aside>

      {/* CHECKOUT */}
      <Modal
        open={isCheckoutOpen}
        onClose={() => setIsCheckoutOpen(false)}
        dismissible={!isProcessing}
        title="Checkout"
        description={`${cartItemCount} ${cartItemCount === 1 ? 'item' : 'items'} · ${rupees(total)}`}
        footer={
          <Button
            size="xl"
            fullWidth
            disabled={!canPlaceOrder}
            loading={isProcessing}
            onClick={handlePlaceOrder}
            leftIcon={<CheckCircle2 className="h-5 w-5" />}
          >
            {isProcessing ? 'Saving bill' : chargeLabel}
          </Button>
        }
      >
        <div className="space-y-5">
          {/* Lines (phones; large screens see them in the side panel) */}
          <section className="lg:hidden" aria-label="Items">
            <div className="mb-1 flex items-center justify-between">
              <h3 className="text-[12px] font-semibold uppercase tracking-wide text-muted">Items</h3>
              <Button
                variant="ghost"
                className="-mr-3 text-danger"
                leftIcon={<Trash2 className="h-4 w-4" />}
                onClick={() => {
                  handleClearCart();
                  setIsCheckoutOpen(false);
                }}
              >
                Clear bill
              </Button>
            </div>
            {orderLines}
          </section>

          {/* Payment */}
          <section aria-label="Payment">
            <h3 className="mb-2 text-[12px] font-semibold uppercase tracking-wide text-muted">Payment</h3>
            <div className="grid grid-cols-3 gap-2">
              {PAYMENT_MODES.map((mode) => {
                const Icon = MODE_ICON[mode];
                return (
                  <Chip
                    key={mode}
                    block
                    selected={paymentMode === mode}
                    onClick={() => selectMode(mode)}
                    className="min-h-[60px] flex-col gap-1 px-2 text-[13px]"
                  >
                    <Icon className="h-5 w-5" />
                    <span className="whitespace-normal text-center leading-4">{PAYMENT_LABEL[mode]}</span>
                  </Chip>
                );
              })}
            </div>
          </section>

          {paymentMode === 'CASH' && (
            <section className="space-y-3 rounded-card border border-line bg-surface-2 p-4" aria-label="Cash">
              <Input
                label="Cash received"
                numeric
                type="number"
                step="any"
                min="0"
                prefix="₹"
                value={cashReceivedText}
                onChange={(e) => setCashReceivedText(e.target.value)}
                placeholder={total.toString()}
                className="text-lg font-bold"
                error={cashShort > 0 ? `${rupees(cashShort)} short` : undefined}
              />
              <div className="flex flex-wrap gap-2">
                {quickCashOptions.map((amount) => (
                  <Chip
                    key={amount}
                    selected={cashReceived === amount}
                    onClick={() => setCashReceivedText(amount.toString())}
                    className="tabular-nums"
                  >
                    {amount === total ? `Exact ${rupees(amount)}` : rupees(amount)}
                  </Chip>
                ))}
              </div>
              {changeDue !== null && cashShort === 0 && (
                <div className="flex items-baseline justify-between rounded-control bg-success-soft px-3 py-2.5">
                  <span className="text-[13px] font-semibold text-success">Change to return</span>
                  <span className="text-xl font-bold tabular-nums text-success">{rupees(changeDue)}</span>
                </div>
              )}
            </section>
          )}

          {paymentMode === 'CUSTOMER_KHATA' && (
            <section className="space-y-3 rounded-card border border-warning/25 bg-warning-soft p-4" aria-label="Customer khata">
              <Input
                label="Customer name"
                list="existing-khata-customers"
                value={custKhataName}
                onChange={(e) => {
                  setCustKhataName(e.target.value);
                  setKhataNameError(null);
                }}
                placeholder="Type or pick a customer"
                error={khataNameError ?? undefined}
                autoComplete="off"
              />
              <datalist id="existing-khata-customers">
                {Array.from(new Set(loadCustomerKhata().map((c) => c.customerName))).map((name) => (
                  <option key={name} value={name} />
                ))}
              </datalist>
              <Input
                label="Mobile number (optional)"
                type="tel"
                inputMode="tel"
                value={custKhataPhone}
                onChange={(e) => setCustKhataPhone(e.target.value)}
                placeholder="98xxxxxxxx"
              />
              <p className="text-[12px] text-muted">
                {rupees(total)} will be added to this customer's balance in Sales → Customer Khata.
              </p>
            </section>
          )}

          {paymentMode === 'STAFF_KHATA' && (
            <section className="space-y-2 rounded-card border border-warning/25 bg-warning-soft p-4" aria-label="Staff khata">
              <label htmlFor="staff-khata-select" className="block text-[13px] font-medium text-ink">
                Staff member
              </label>
              <select
                id="staff-khata-select"
                value={khataStaffId}
                onChange={(e) => setKhataStaffId(Number(e.target.value))}
                className={inputClass()}
              >
                {staffList.map((st) => (
                  <option key={st.id} value={st.id}>
                    {st.name} ({st.role})
                  </option>
                ))}
              </select>
              <p className="text-[12px] text-muted">
                {rupees(total)} goes to their monthly staff food khata instead of customer sales.
              </p>
            </section>
          )}

          {/* Bill details */}
          <section className="space-y-3" aria-label="Bill details">
            <h3 className="text-[12px] font-semibold uppercase tracking-wide text-muted">Bill details</h3>
            <div className="grid gap-3 sm:grid-cols-2">
              <Input
                label="Customer name (optional)"
                value={customerName}
                onChange={(e) => setCustomerName(e.target.value)}
                placeholder="e.g. Rahul, Table 2"
              />
              <Input
                label="Discount in ₹"
                numeric
                type="number"
                min="0"
                prefix="₹"
                value={discountFlatText}
                onChange={(e) => {
                  setDiscountFlatText(e.target.value);
                  setDiscountPercent(0);
                }}
                placeholder="0"
              />
            </div>
            {discountChips}
            {gstRow}
            <div className="rounded-card border border-line p-4">{totalsBlock}</div>
          </section>
        </div>
      </Modal>
    </div>
  );
};
