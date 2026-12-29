import { ExpensesPanel } from './ExpensesPanel';
import React, { useState } from 'react';
import { BillWithItems, ReceiptData } from '../types';
import { ReceiptText, BookUser, ShoppingCart, Wallet } from 'lucide-react';
import { cn } from '../ui';
import { FOCUS_RING } from '../ui/styles';
import { SalesOverview } from './SalesOverview';
import { KhataPanel } from './KhataPanel';
import { PurchasePanel } from './PurchasePanel';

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
  // Phase 4c: bumped when expenses / closings change so the overview re-reads them.
  const [expenseTick, setExpenseTick] = useState(0);

  // Khata and Purchase re-read their data each time their tab opens (they mount fresh).
  const openTab = (id: SalesTab) => setSalesMainTab(id);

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

        {salesMainTab === 'DAILY_PURCHASE' && <PurchasePanel bills={bills} />}

      {salesMainTab === 'EXPENSES' && (
        <div className="mb-5">
          <ExpensesPanel onChanged={() => setExpenseTick((t) => t + 1)} />
        </div>
      )}

      {salesMainTab === 'BILLS' && (
        <SalesOverview
          bills={bills}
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
