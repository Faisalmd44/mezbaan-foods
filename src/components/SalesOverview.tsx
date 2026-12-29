// Phase 6c: Sales → Sales & Bills, rebuilt with the kit. Numbers come from
// src/sales/salesView.ts and src/finance/profit.ts (same rules as before).
import { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, ChevronUp, FileText, Search, TrendingDown, X } from 'lucide-react';
import type { BillWithItems, ReceiptData } from '../types';
import { formatPrice, formatTime } from '../utils/format';
import { Badge, Button, Card, CardHeader, Chip, EmptyState, Input, cn } from '../ui';
import { FOCUS_RING } from '../ui/styles';
import { CloseDayCard } from './CloseDayCard';
import { authController } from '../auth/authController';
import { computeProfit, makePeriod } from '../finance/profit';
import { loadMenuNameSources, loadSalaryPayments } from '../finance/sources';
import { loadItemRecipes } from '../utils/recipeCosting';
import { loadStaffKhata } from '../utils/staffKhata';
import type { DailyPurchaseLedger } from '../utils/dailyPurchase';
import { loadRefunds } from '../refunds/refunds';
import { loadExpenses } from '../expenses/expenses';
import { billToReceipt } from '../utils/billToReceipt';
import { PAYMENT_LABEL } from '../pos/cart';
import {
  billsInScope, filterLedger, newestFirst, refundedByBill, scopeTotals, weekDays,
  LEDGER_PAGE, PERIOD_LABEL, type DateRangeFilter, type LedgerPaymentFilter
} from '../sales/salesView';

const rupees = (n: number) => `₹${formatPrice(n)}`;

function longDate(dateKey: string): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  return new Date(y, m - 1, d, 12).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });
}

function modeTone(mode: string): 'success' | 'info' | 'neutral' | 'warning' {
  return mode === 'CASH' ? 'success' : mode === 'UPI' ? 'info' : mode === 'OTHER' ? 'neutral' : 'warning';
}

const LEDGER_FILTERS: { id: LedgerPaymentFilter; label: string }[] = [
  { id: 'ALL', label: 'All' },
  { id: 'CASH', label: 'Cash' },
  { id: 'UPI', label: 'UPI' },
  { id: 'OTHER', label: 'Card / Other' },
];

interface Props {
  bills: BillWithItems[];
  purchaseLedger: DailyPurchaseLedger;
  /** Bumped when expenses / closings change, so profit re-reads them. */
  refreshKey: number;
  onSelectReceipt: (receipt: ReceiptData) => void;
  onOpenExpenses: () => void;
  onChanged: () => void;
}

export function SalesOverview({ bills, purchaseLedger, refreshKey, onSelectReceipt, onOpenExpenses, onChanged }: Props) {
  const [dateFilter, setDateFilter] = useState<DateRangeFilter>('week');
  const [selectedDayKey, setSelectedDayKey] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [paymentFilter, setPaymentFilter] = useState<LedgerPaymentFilter>('ALL');
  const [showFoodCost, setShowFoodCost] = useState(false);
  const [shown, setShown] = useState(LEDGER_PAGE);

  const week = useMemo(() => weekDays(bills), [bills]);
  const scoped = useMemo(() => billsInScope(bills, dateFilter, selectedDayKey), [bills, dateFilter, selectedDayKey]);
  const totals = useMemo(() => scopeTotals(scoped), [scoped]);
  const ledger = useMemo(() => newestFirst(filterLedger(scoped, paymentFilter, searchQuery)), [scoped, paymentFilter, searchQuery]);
  const refunds = useMemo(() => loadRefunds(), [bills, refreshKey]);
  const refunded = useMemo(() => refundedByBill(refunds), [refunds]);
  const mayProfit = authController.can('reports.profit');

  // All profit maths lives in src/finance/profit.ts (shared with Home and the AI assistant).
  const profit = useMemo(() => {
    const period = makePeriod({ filter: dateFilter, selectedDayKey });
    return computeProfit({
      bills: scoped,
      period,
      recipes: loadItemRecipes(),
      menuSources: loadMenuNameSources(),
      staffKhata: loadStaffKhata(),
      salaryPayments: loadSalaryPayments(),
      overheadByMonth: {},
      purchaseLedger,
      refunds,
      expenses: loadExpenses(),
    });
  }, [scoped, dateFilter, selectedDayKey, purchaseLedger, refunds, refreshKey]);

  const scopeLabel = selectedDayKey ? longDate(selectedDayKey) : PERIOD_LABEL[dateFilter];
  const maxDay = Math.max(1, ...week.map((d) => d.total));
  const setPeriod = (f: DateRangeFilter) => {
    setDateFilter(f);
    setSelectedDayKey(null);
    setShown(LEDGER_PAGE);
  };
  const toggleDay = (key: string) => {
    setSelectedDayKey((prev) => (prev === key ? null : key));
    setShown(LEDGER_PAGE);
  };

  const splitRows = [
    { key: 'cash', label: 'Cash', value: totals.cash, bar: 'bg-success' },
    { key: 'upi', label: 'UPI', value: totals.upi, bar: 'bg-info' },
    { key: 'khata', label: 'Khata', value: totals.khata, bar: 'bg-warning' },
    { key: 'other', label: 'Other', value: totals.other, bar: 'bg-muted' },
  ];

  return (
    <div className="space-y-4">
      {/* Period */}
      <div className="flex gap-1 rounded-control border border-line bg-surface-2 p-1" role="group" aria-label="Period">
        {(Object.keys(PERIOD_LABEL) as DateRangeFilter[]).map((f) => {
          const on = dateFilter === f && !selectedDayKey;
          return (
            <button
              key={f}
              type="button"
              aria-pressed={on}
              onClick={() => setPeriod(f)}
              className={cn(
                'min-h-[44px] flex-1 rounded-[10px] px-2 text-[13px] font-semibold transition-colors',
                FOCUS_RING,
                on ? 'bg-surface text-ink shadow-sm' : 'text-muted hover:text-ink'
              )}
            >
              {PERIOD_LABEL[f]}
            </button>
          );
        })}
      </div>

      {/* Totals for the scope */}
      <Card padding="lg">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-[13px] font-medium text-muted">Sales · {scopeLabel}</p>
            <p className="mt-1 text-[32px] font-bold leading-10 tracking-tight tabular-nums text-ink">{rupees(totals.total)}</p>
            <p className="mt-1 text-[13px] text-muted tabular-nums">
              {totals.count} {totals.count === 1 ? 'bill' : 'bills'}
              {totals.count > 0 && <> · avg {rupees(totals.average)}</>}
            </p>
          </div>
          {selectedDayKey && (
            <Button variant="secondary" leftIcon={<X className="h-4 w-4" />} onClick={() => setSelectedDayKey(null)}>
              {PERIOD_LABEL[dateFilter]}
            </Button>
          )}
        </div>

        {profit.refunds > 0 && (
          <div className="mt-3 flex items-center gap-2 rounded-control bg-danger-soft px-3 py-2 text-[13px] tabular-nums">
            <TrendingDown className="h-4 w-4 shrink-0 text-danger" aria-hidden="true" />
            <span className="text-ink">
              Refunds <span className="font-semibold text-danger">−{rupees(profit.refunds)}</span>
            </span>
            <span className="ml-auto text-ink">
              Net <span className="font-semibold">{rupees(profit.sales.grossCollected - profit.refunds)}</span>
            </span>
          </div>
        )}

        <div className="mt-5">
          <div className="flex h-2 overflow-hidden rounded-full bg-surface-2" aria-hidden="true">
            {totals.total > 0 &&
              splitRows.map((r) => (r.value > 0 ? <div key={r.key} className={r.bar} style={{ width: `${(r.value / totals.total) * 100}%` }} /> : null))}
          </div>
          <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-4">
            {splitRows.map((r) => (
              <div key={r.key} className="flex items-center gap-2">
                <span className={cn('h-2 w-2 shrink-0 rounded-full', r.bar)} aria-hidden="true" />
                <dt className="text-[13px] text-muted">{r.label}</dt>
                <dd className="ml-auto text-[13px] font-semibold tabular-nums text-ink sm:ml-1">{rupees(r.value)}</dd>
              </div>
            ))}
          </dl>
        </div>
      </Card>

      {/* This week, tap a day */}
      <Card padding="lg">
        <CardHeader title="This week" subtitle="Tap a day to see only its bills" />
        <div className="mt-4 flex h-40 items-end gap-1.5" role="group" aria-label="Days this week">
          {week.map((d) => {
            const selected = selectedDayKey === d.dateKey;
            return (
              <button
                key={d.dateKey}
                type="button"
                disabled={d.isFuture}
                aria-pressed={selected}
                aria-label={`${longDate(d.dateKey)}: ${rupees(d.total)}, ${d.count} bills`}
                onClick={() => toggleDay(d.dateKey)}
                className={cn(
                  'flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1.5 rounded-control pb-1 pt-2 transition-colors disabled:opacity-40',
                  FOCUS_RING,
                  selected ? 'bg-surface-2' : 'hover:bg-surface-2'
                )}
              >
                <span className="text-[11px] font-medium tabular-nums text-muted">
                  {d.total > 0 ? (d.total >= 1000 ? `${(d.total / 1000).toFixed(1)}k` : Math.round(d.total)) : ''}
                </span>
                <span
                  aria-hidden="true"
                  className={cn(
                    'w-full max-w-9 rounded-t-md',
                    selected ? 'bg-ink' : d.isToday ? 'bg-brand' : d.total > 0 ? 'bg-line-strong' : 'bg-line'
                  )}
                  style={{ height: `${Math.max(3, (d.total / maxDay) * 100)}%` }}
                />
                <span className={cn('text-[11px] leading-4', d.isToday || selected ? 'font-semibold text-ink' : 'text-muted')}>
                  {d.dayName}
                  <span className="block tabular-nums">{d.dayOfMonth}</span>
                </span>
              </button>
            );
          })}
        </div>
      </Card>

      {/* Phase 4e: daily closing (cash count) */}
      <CloseDayCard onChanged={onChanged} dataVersion={refunds} />

      {/* Phase 3: profit and partner share are Admin-only (reports.profit) */}
      {mayProfit && (
        <Card padding="lg" className="space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="text-[13px] font-medium text-muted">Net profit · {scopeLabel}</p>
              <p className={cn('mt-1 text-[28px] font-bold leading-9 tabular-nums', profit.netProfit >= 0 ? 'text-success' : 'text-danger')}>
                {profit.netProfit < 0 ? '−' : ''}
                {rupees(Math.abs(profit.netProfit))}
              </p>
            </div>
            <dl className="grid grid-cols-2 gap-2">
              <div className="rounded-control border border-brand/20 bg-brand-soft px-3 py-2">
                <dt className="text-[12px] font-medium text-brand-text">Partner 5%</dt>
                <dd className="text-sm font-bold tabular-nums text-ink">{rupees(profit.partnerShare5)}</dd>
              </div>
              <div className="rounded-control bg-surface-2 px-3 py-2">
                <dt className="text-[12px] text-muted">Owner 95%</dt>
                <dd className="text-sm font-bold tabular-nums text-ink">{rupees(profit.ownerShare95)}</dd>
              </div>
            </dl>
          </div>

          <dl className="divide-y divide-line rounded-control border border-line text-[13px] tabular-nums">
            <Row label="Sales" value={profit.sales.grossCollected} />
            {profit.refunds > 0 && <Row label="Refunds" value={profit.refunds} minus />}
            <div>
              <button
                type="button"
                onClick={() => setShowFoodCost(!showFoodCost)}
                aria-expanded={showFoodCost}
                className={cn('flex min-h-[44px] w-full items-center justify-between gap-3 px-4 text-left hover:bg-surface-2', FOCUS_RING)}
              >
                <span className="flex items-center gap-1.5 text-muted">
                  <span className="w-3 font-semibold text-danger">−</span> Food cost (recipes)
                  {showFoodCost ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                </span>
                <span className="font-medium text-ink">{rupees(profit.recipeMakingCost)}</span>
              </button>
              {showFoodCost && (
                <div className="border-t border-line bg-surface-2 px-4 py-2">
                  {profit.rawMaterialItems.length === 0 ? (
                    <p className="py-2 text-[12px] text-muted">No items sold in this period.</p>
                  ) : (
                    <ul className="max-h-56 divide-y divide-line overflow-y-auto">
                      {profit.rawMaterialItems.map((it, idx) => (
                        <li key={idx} className="flex items-center justify-between gap-3 py-2">
                          <div className="min-w-0">
                            <p className="truncate text-[13px] font-medium text-ink">{it.name}</p>
                            <p className="text-[12px] text-muted">
                              {it.hasRecipe ? `${it.qtySold} sold × ${rupees(it.unitCost)}` : `${it.qtySold} sold`}
                            </p>
                          </div>
                          {it.hasRecipe ? (
                            <span className="font-medium text-ink">{rupees(it.totalCost)}</span>
                          ) : (
                            <Badge tone="warning" size="sm">
                              No recipe cost
                            </Badge>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </div>
            <Row label="Staff & salary" value={profit.staffExpense} minus />
            <Row label="Expenses" value={profit.dayExpenses} minus />
            {profit.overhead > 0 && <Row label="Monthly fixed" value={profit.overhead} minus />}
            <div className="flex min-h-[48px] items-center justify-between gap-3 px-4">
              <dt className="font-semibold text-ink">Net profit</dt>
              <dd className={cn('text-[15px] font-bold', profit.netProfit >= 0 ? 'text-success' : 'text-danger')}>
                {profit.netProfit < 0 ? '−' : ''}
                {rupees(Math.abs(profit.netProfit))}
              </dd>
            </div>
          </dl>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-[12px] text-muted tabular-nums">
              Purchases in this period: {rupees(profit.purchaseLedgerTotal)} (for reference; food cost comes from recipes)
            </p>
            <Button variant="ghost" className="-mr-3 text-brand-text" rightIcon={<ChevronRight className="h-4 w-4" />} onClick={onOpenExpenses}>
              Expense book
            </Button>
          </div>
        </Card>
      )}

      {/* Bills */}
      <Card padding="none">
        <div className="space-y-3 px-4 pb-3 pt-4 sm:px-5">
          <div className="flex items-baseline justify-between gap-3">
            <h3 className="text-[15px] font-semibold text-ink">Bills · {scopeLabel}</h3>
            <span className="text-[13px] text-muted tabular-nums">{ledger.length}</span>
          </div>
          <Input
            type="text"
            inputMode="search"
            aria-label="Search bills"
            placeholder="Customer, bill number, staff or dish"
            prefix={<Search />}
            value={searchQuery}
            onChange={(e) => {
              setSearchQuery(e.target.value);
              setShown(LEDGER_PAGE);
            }}
            wrapperClassName="space-y-0"
            className="bg-surface-2"
          />
          <div className="no-scrollbar -mx-1 flex gap-2 overflow-x-auto px-1" role="group" aria-label="Payment">
            {LEDGER_FILTERS.map((f) => (
              <Chip key={f.id} selected={paymentFilter === f.id} onClick={() => setPaymentFilter(f.id)}>
                {f.label}
              </Chip>
            ))}
          </div>
        </div>

        {ledger.length === 0 ? (
          <EmptyState
            icon={<FileText />}
            title="No bills here"
            description={selectedDayKey ? 'Pick another day, or clear the day to see the whole period.' : 'Bills made in Billing appear here.'}
            className="border-t border-line"
          />
        ) : (
          <>
            <ul className="divide-y divide-line border-t border-line">
              {ledger.slice(0, shown).map((item) => {
                const b = item.bill;
                const back = refunded.get(b.billNumber) ?? 0;
                return (
                  <li key={b.id ?? b.billNumber}>
                    <button
                      type="button"
                      onClick={() => onSelectReceipt(billToReceipt(item))}
                      aria-label={`Bill ${b.billNumber}, ${rupees(b.totalAmount)}. Open receipt`}
                      className="flex min-h-[60px] w-full items-center gap-3 px-4 py-2.5 text-left outline-none transition-colors hover:bg-surface-2 focus-visible:bg-surface-2 active:bg-surface-2 sm:px-5"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="flex items-center gap-2">
                          <span className="truncate text-sm font-semibold text-ink">{b.customerName?.trim() || b.billNumber}</span>
                          {back > 0 && (
                            <Badge tone="danger" size="sm">
                              Refund −{rupees(back)}
                            </Badge>
                          )}
                        </p>
                        <p className="mt-0.5 flex items-center gap-2 text-[12px] text-muted tabular-nums">
                          <Badge tone={modeTone(b.paymentMode)} size="sm">
                            {PAYMENT_LABEL[b.paymentMode] ?? b.paymentMode}
                          </Badge>
                          <span className="truncate">
                            {new Date(b.timestamp).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })} · {formatTime(b.timestamp)} ·{' '}
                            {b.itemCount} items · {b.staffName}
                            {b.customerName?.trim() ? ` · ${b.billNumber}` : ''}
                          </span>
                        </p>
                      </div>
                      <span className="text-right text-sm font-semibold tabular-nums text-ink">{rupees(b.totalAmount)}</span>
                      <ChevronRight className="h-4 w-4 shrink-0 text-faint" aria-hidden="true" />
                    </button>
                  </li>
                );
              })}
            </ul>
            {ledger.length > shown && (
              <div className="border-t border-line p-3">
                <Button variant="secondary" fullWidth onClick={() => setShown((n) => n + LEDGER_PAGE)}>
                  Show {Math.min(LEDGER_PAGE, ledger.length - shown)} more of {ledger.length - shown}
                </Button>
              </div>
            )}
          </>
        )}
      </Card>
    </div>
  );
}

function Row({ label, value, minus = false }: { label: string; value: number; minus?: boolean }) {
  return (
    <div className="flex min-h-[44px] items-center justify-between gap-3 px-4">
      <dt className="flex items-center gap-1.5 text-muted">
        <span className={cn('w-3 font-semibold', minus ? 'text-danger' : 'text-success')}>{minus ? '−' : ''}</span>
        {label}
      </dt>
      <dd className="font-medium text-ink">{rupees(value)}</dd>
    </div>
  );
}
