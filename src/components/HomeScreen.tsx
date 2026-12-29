import { useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  BookOpen,
  ChevronRight,
  HandCoins,
  Lock,
  Package,
  Plus,
  ReceiptText,
  TrendingDown,
  TrendingUp,
  Wallet,
} from 'lucide-react';
import type { AppScreen, BillWithItems, MenuItem, ReceiptData, Staff } from '../types';
import { Badge, Button, Card, CardButton, CardHeader, EmptyState, cn } from '../ui';
import { formatPrice, formatTime } from '../utils/format';
import { buildDashboardSummary, greetingFor } from '../dashboard/summary';
import { billToReceipt } from '../utils/billToReceipt';
import { loadRefunds } from '../refunds/refunds';
import { loadCustomerKhata } from '../utils/customerKhata';
import { isDayClosed, loadClosings } from '../closing/dailyClosing';
import { stockLevels } from '../inventory/inventory';
import { can } from '../auth/permissions';
import { computeProfit, makePeriod, filterBillsInPeriod } from '../finance/profit';
import { loadMenuNameSources, loadSalaryPayments } from '../finance/sources';
import { loadItemRecipes } from '../utils/recipeCosting';
import { loadStaffKhata } from '../utils/staffKhata';
import { loadPurchaseLedger } from '../utils/dailyPurchase';
import { loadExpenses } from '../expenses/expenses';
import { PAYMENT_LABEL } from '../pos/cart';

interface HomeScreenProps {
  bills: BillWithItems[];
  menuItems: MenuItem[];
  currentStaff: Staff;
  onNavigate: (screen: AppScreen) => void;
  onSelectReceipt: (receipt: ReceiptData) => void;
}

const rupees = (n: number) => `₹${formatPrice(n)}`;

/** "MZB-20261229-0002" -> "No. 0002" style short number (the full number is on the receipt). */
function shortBillNo(billNumber: string): string {
  const last = String(billNumber).split('-').pop();
  return last && last !== billNumber ? `#${last}` : billNumber;
}

function modeTone(mode: string): 'success' | 'info' | 'neutral' | 'warning' {
  return mode === 'CASH' ? 'success' : mode === 'UPI' ? 'info' : mode === 'OTHER' ? 'neutral' : 'warning';
}

/** "Mon, 29 Dec" */
function shortDate(ts: number): string {
  return new Date(ts).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });
}

function dayLabel(dateKey: string): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  return shortDate(new Date(y, m - 1, d, 12).getTime());
}

/**
 * Home dashboard (Phase 6b): today's sales at a glance, what needs attention,
 * and a big "New bill" button. Each card shows only what the signed-in
 * person may see (profit needs reports.profit, khata needs khata.customer...).
 */
export function HomeScreen({ bills, menuItems, currentStaff, onNavigate, onSelectReceipt }: HomeScreenProps) {
  // Re-read once a minute so "yesterday by this time" and the day stay current.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(id);
  }, []);

  const mayBill = can(currentStaff, 'billing');
  const mayProfit = can(currentStaff, 'reports.profit');
  const mayKhata = can(currentStaff, 'khata.customer');
  const mayStock = can(currentStaff, 'stock.manage') || can(currentStaff, 'stock.waste');
  const mayMenu = can(currentStaff, 'menu.manage');
  const mayClose = can(currentStaff, 'day.close');

  const summary = useMemo(() => {
    const closings = loadClosings();
    const closedDays = new Set(closings.map((c) => c.dateKey).filter((k) => isDayClosed(k, closings)));
    return buildDashboardSummary({
      bills,
      refunds: loadRefunds(),
      customerKhata: loadCustomerKhata(),
      closedDays,
      now,
    });
  }, [bills, now]);

  // Same profit maths as Sales → Today (src/finance/profit.ts).
  const profitToday = useMemo(() => {
    if (!mayProfit) return null;
    try {
      const period = makePeriod({ filter: 'today', now: new Date(now) });
      return computeProfit({
        bills: filterBillsInPeriod(bills, period),
        period,
        recipes: loadItemRecipes(),
        menuSources: loadMenuNameSources(),
        staffKhata: loadStaffKhata(),
        salaryPayments: loadSalaryPayments(),
        overheadByMonth: {},
        purchaseLedger: loadPurchaseLedger(),
        refunds: loadRefunds(),
        expenses: loadExpenses(),
      });
    } catch (err) {
      console.error('[home] profit failed', err);
      return null;
    }
  }, [bills, now, mayProfit]);

  const lowStock = useMemo(() => {
    if (!mayStock) return 0;
    try {
      return stockLevels(now).lowCount;
    } catch {
      return 0;
    }
  }, [mayStock, now, bills]);

  const menuOff = menuItems.filter((m) => !m.isAvailable).length;

  const alerts: { key: string; tone: 'warning' | 'danger'; text: string; action?: () => void; actionLabel?: string }[] = [];
  if (mayClose && summary.unclosedDay) {
    alerts.push({
      key: 'unclosed',
      tone: 'warning',
      text: `${dayLabel(summary.unclosedDay)} was not closed. Count the cash and close it.`,
      action: () => onNavigate('SALES'),
      actionLabel: 'Open Sales',
    });
  }
  if (mayStock && lowStock > 0) {
    alerts.push({
      key: 'stock',
      tone: 'warning',
      text: `${lowStock} ${lowStock === 1 ? 'ingredient is' : 'ingredients are'} low on stock.`,
      action: () => onNavigate('SALES'),
      actionLabel: 'See stock',
    });
  }
  if (menuOff > 0 && (mayMenu || mayBill)) {
    alerts.push({
      key: 'menu',
      tone: 'warning',
      text: `${menuOff} menu ${menuOff === 1 ? 'item is' : 'items are'} switched off or out of stock.`,
      action: mayMenu ? () => onNavigate('MENU') : undefined,
      actionLabel: 'Open Menu',
    });
  }

  const s = summary;
  const splitRows = [
    { key: 'cash', label: PAYMENT_LABEL.CASH, value: s.split.cash, bar: 'bg-success' },
    { key: 'upi', label: PAYMENT_LABEL.UPI, value: s.split.upi, bar: 'bg-info' },
    { key: 'khata', label: 'Khata', value: s.split.khata, bar: 'bg-warning' },
    { key: 'other', label: PAYMENT_LABEL.OTHER, value: s.split.other, bar: 'bg-muted' },
  ];
  const maxDay = Math.max(1, ...s.last7Days.map((d) => d.total));

  return (
    <div className="pos-content-scroll bg-canvas">
      <div className="mx-auto w-full max-w-5xl space-y-4 px-4 pt-4 sm:px-6 sm:pt-6">
        {/* Greeting */}
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[13px] font-medium text-muted">{shortDate(now)}</p>
            <h2 className="truncate text-[22px] font-bold leading-8 tracking-tight text-ink">
              {greetingFor(now)}, {currentStaff.name}
            </h2>
          </div>
          {s.todayClosed ? (
            <Badge tone="neutral" className="mt-1">
              <Lock className="h-3 w-3" /> Day closed
            </Badge>
          ) : (
            <Badge tone="success" dot className="mt-1">
              Open
            </Badge>
          )}
        </div>

        {/* Needs attention */}
        {alerts.length > 0 && (
          <div className="space-y-2" role="status">
            {alerts.map((a) => (
              <div
                key={a.key}
                className="flex items-center gap-3 rounded-card border border-warning/25 bg-warning-soft px-4 py-2"
              >
                <AlertTriangle className="h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
                <p className="min-w-0 flex-1 py-1.5 text-[13px] font-medium text-ink">{a.text}</p>
                {a.action && (
                  <Button variant="ghost" className="-mr-2 shrink-0 text-warning" onClick={a.action}>
                    {a.actionLabel}
                  </Button>
                )}
              </div>
            ))}
          </div>
        )}

        <div className="grid gap-4 lg:grid-cols-3">
          {/* Today's sales */}
          <Card padding="lg" className="lg:col-span-2">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-[13px] font-medium text-muted">Sales today</p>
                <p className="mt-1 text-[34px] font-bold leading-10 tracking-tight tabular-nums text-ink">{rupees(s.gross)}</p>
                <p className="mt-1 text-[13px] text-muted tabular-nums">
                  {s.billCount} {s.billCount === 1 ? 'bill' : 'bills'}
                  {s.billCount > 0 && <> · avg {rupees(s.averageBill)}</>}
                </p>
              </div>
              {s.changePct !== null && (
                <Badge tone={s.changePct >= 0 ? 'success' : 'danger'} title={`Yesterday by this time: ${rupees(s.yesterdaySameTime)}`}>
                  {s.changePct >= 0 ? <TrendingUp className="h-3.5 w-3.5" /> : <TrendingDown className="h-3.5 w-3.5" />}
                  {s.changePct >= 0 ? '+' : ''}
                  {s.changePct}% vs yesterday
                </Badge>
              )}
            </div>

            {s.refunds > 0 && (
              <p className="mt-3 text-[13px] text-muted tabular-nums">
                Refunds <span className="font-semibold text-danger">−{rupees(s.refunds)}</span> · Net{' '}
                <span className="font-semibold text-ink">{rupees(s.net)}</span>
              </p>
            )}

            {/* Payment split */}
            <div className="mt-5">
              <div className="flex h-2 overflow-hidden rounded-full bg-surface-2" aria-hidden="true">
                {s.gross > 0 &&
                  splitRows.map((r) =>
                    r.value > 0 ? <div key={r.key} className={r.bar} style={{ width: `${(r.value / s.gross) * 100}%` }} /> : null,
                  )}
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

            {mayBill && (
              <Button size="xl" fullWidth className="mt-5" leftIcon={<Plus className="h-5 w-5" />} onClick={() => onNavigate('POS')}>
                New bill
              </Button>
            )}
          </Card>

          {/* Right column: profit / khata */}
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-1">
            {profitToday && (
              <CardButton onClick={() => onNavigate('SALES')} aria-label="Profit today, open Sales">
                <CardHeader icon={<Wallet />} title="Profit today" subtitle="After food cost, staff and expenses" />
                <p
                  className={cn(
                    'mt-3 text-2xl font-bold tabular-nums',
                    profitToday.netProfit >= 0 ? 'text-success' : 'text-danger',
                  )}
                >
                  {profitToday.netProfit < 0 ? '−' : ''}
                  {rupees(Math.abs(profitToday.netProfit))}
                </p>
              </CardButton>
            )}
            {mayKhata && (
              <CardButton onClick={() => onNavigate('SALES')} aria-label="Customer khata, open Sales">
                <CardHeader
                  icon={<HandCoins />}
                  title="Khata due"
                  subtitle={
                    s.khataCustomersDue > 0
                      ? `${s.khataCustomersDue} ${s.khataCustomersDue === 1 ? 'customer owes' : 'customers owe'}`
                      : 'Nobody owes anything'
                  }
                />
                <p className="mt-3 text-2xl font-bold tabular-nums text-ink">{rupees(s.khataDue)}</p>
              </CardButton>
            )}
          </div>
        </div>

        <div className="grid gap-4 lg:grid-cols-3">
          {/* Last 7 days */}
          <Card padding="lg" className="lg:col-span-2">
            <CardHeader title="Last 7 days" subtitle="Bill totals per day" />
            <div className="mt-5 flex h-36 items-end gap-2" role="img" aria-label="Sales for the last 7 days">
              {s.last7Days.map((d) => (
                <div key={d.dateKey} className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1.5">
                  <span className="text-[11px] font-medium tabular-nums text-muted">
                    {d.total > 0 ? (d.total >= 1000 ? `${(d.total / 1000).toFixed(1)}k` : Math.round(d.total)) : ''}
                  </span>
                  <div
                    className={cn('w-full max-w-10 rounded-t-md', d.isToday ? 'bg-brand' : 'bg-line-strong')}
                    style={{ height: `${Math.max(d.total > 0 ? 4 : 2, (d.total / maxDay) * 100)}%` }}
                    title={`${dayLabel(d.dateKey)}: ${rupees(d.total)}`}
                  />
                  <span className={cn('text-[11px]', d.isToday ? 'font-semibold text-ink' : 'text-muted')}>{d.label}</span>
                </div>
              ))}
            </div>
          </Card>

          {/* Top items */}
          <Card padding="lg">
            <CardHeader title="Top items today" />
            {s.topItems.length === 0 ? (
              <p className="mt-4 text-[13px] text-muted">No items sold yet today.</p>
            ) : (
              <ol className="mt-3 divide-y divide-line">
                {s.topItems.map((it, i) => (
                  <li key={it.name} className="flex items-center gap-3 py-2.5">
                    <span className="w-4 text-[13px] font-semibold tabular-nums text-faint">{i + 1}</span>
                    <span className="min-w-0 flex-1 truncate text-sm font-medium text-ink">{it.name}</span>
                    <span className="text-[13px] tabular-nums text-muted">×{it.qty}</span>
                  </li>
                ))}
              </ol>
            )}
          </Card>
        </div>

        {/* Recent bills */}
        <Card padding="none">
          <div className="flex items-center justify-between gap-3 px-5 pt-4">
            <h3 className="text-[15px] font-semibold text-ink">Recent bills</h3>
            <Button variant="ghost" className="-mr-3 text-brand-text" rightIcon={<ArrowRight className="h-4 w-4" />} onClick={() => onNavigate('SALES')}>
              All sales
            </Button>
          </div>
          {s.recentBills.length === 0 ? (
            <EmptyState
              icon={<ReceiptText />}
              title="No bills yet"
              description="Bills you make appear here."
              action={
                mayBill ? (
                  <Button leftIcon={<Plus className="h-4 w-4" />} onClick={() => onNavigate('POS')}>
                    Make the first bill
                  </Button>
                ) : undefined
              }
            />
          ) : (
            <ul className="mt-1 divide-y divide-line">
              {s.recentBills.map((b) => (
                <li key={b.bill.billNumber}>
                  <button
                    type="button"
                    onClick={() => onSelectReceipt(billToReceipt(b))}
                    className="flex min-h-[56px] w-full items-center gap-3 px-5 py-2.5 text-left outline-none transition-colors hover:bg-surface-2 focus-visible:bg-surface-2 active:bg-surface-2"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold text-ink">
                        {b.bill.customerName?.trim() || `Bill ${shortBillNo(b.bill.billNumber)}`}
                      </p>
                      <p className="mt-0.5 flex items-center gap-2 text-[12px] text-muted tabular-nums">
                        <Badge tone={modeTone(b.bill.paymentMode)} size="sm">
                          {PAYMENT_LABEL[b.bill.paymentMode] ?? b.bill.paymentMode}
                        </Badge>
                        <span className="truncate">
                          {formatTime(b.bill.timestamp)}
                          {new Date(b.bill.timestamp).toDateString() !== new Date(now).toDateString() && ` · ${shortDate(b.bill.timestamp)}`}
                          {b.bill.customerName?.trim() ? ` · ${shortBillNo(b.bill.billNumber)}` : ''}
                        </span>
                      </p>
                    </div>
                    <span className="w-24 text-right text-sm font-semibold tabular-nums text-ink">{rupees(b.bill.totalAmount)}</span>
                    <ChevronRight className="h-4 w-4 shrink-0 text-faint" aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Card>

        {/* Shortcuts */}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Shortcut icon={<ReceiptText />} label="Sales & reports" onClick={() => onNavigate('SALES')} />
          {mayClose && <Shortcut icon={<Lock />} label="Close the day" onClick={() => onNavigate('SALES')} />}
          {mayStock && <Shortcut icon={<Package />} label="Stock" onClick={() => onNavigate('SALES')} />}
          {mayMenu && <Shortcut icon={<BookOpen />} label="Menu" onClick={() => onNavigate('MENU')} />}
        </div>
      </div>
    </div>
  );
}

function Shortcut({ icon, label, onClick }: { icon: ReactNode; label: string; onClick: () => void }) {
  return (
    <CardButton padding="sm" onClick={onClick} className="flex min-h-[64px] items-center gap-3">
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-control bg-surface-2 text-ink [&>svg]:h-5 [&>svg]:w-5">{icon}</span>
      <span className="text-sm font-semibold text-ink">{label}</span>
    </CardButton>
  );
}
