// Phase 6d: Sales → Khata (customer udhaar), rebuilt with the kit.
// Same rules as before: entries go through recordManualKhataEntry (Phase 4a),
// deletes need khata.delete and respect closed days (Phase 4e).
import { useMemo, useState } from 'react';
import { BookUser, ChevronDown, HandCoins, MessageCircle, Phone, Plus, Search, Trash2, UserX } from 'lucide-react';
import { formatPrice } from '../utils/format';
import { authController } from '../auth/authController';
import { allowChangeOn } from '../closing/guards';
import { isDayClosed } from '../closing/dailyClosing';
import { recordManualKhataEntry } from '../khata/khataRevenue';
import { clearCustomerAccount, deleteCustomerKhataTx, getTodayStr, loadCustomerKhata, type CustomerKhataTx } from '../utils/customerKhata';
import {
  entryError, groupAccounts, khataTotals, visibleAccounts, whatsAppMessage, whatsAppUrl,
  type KhataAccount, type KhataFilter
} from '../khata/khataAccounts';
import { Badge, Button, Card, Chip, EmptyState, Input, Modal, cn } from '../ui';
import { FOCUS_RING } from '../ui/styles';

const rupees = (n: number) => `₹${formatPrice(n)}`;

function niceDate(dateStr: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return dateStr;
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(y, m - 1, d, 12).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}

type EntryType = 'UDHAAR' | 'PAYMENT';

interface EntryDraft {
  type: EntryType;
  name: string;
  phone: string;
  amount: string;
  note: string;
  date: string;
  mode: 'CASH' | 'UPI';
}

function BalanceText({ balance, className }: { balance: number; className?: string }) {
  if (balance > 0) return <span className={cn('font-bold tabular-nums text-danger', className)}>{rupees(balance)}</span>;
  if (balance < 0) return <span className={cn('font-bold tabular-nums text-success', className)}>{rupees(-balance)} advance</span>;
  return (
    <Badge tone="success" size="sm">
      Settled
    </Badge>
  );
}

export function KhataPanel() {
  const [txs, setTxs] = useState<CustomerKhataTx[]>(() => loadCustomerKhata());
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<KhataFilter>('ALL');
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [draft, setDraft] = useState<EntryDraft | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const accounts = useMemo(() => groupAccounts(txs), [txs]);
  const totals = useMemo(() => khataTotals(accounts), [accounts]);
  const shown = useMemo(() => visibleAccounts(accounts, search, filter), [accounts, search, filter]);
  const byKey = useMemo(() => new Map(accounts.map((a) => [a.key, a])), [accounts]);
  const reload = () => setTxs(loadCustomerKhata());

  const openEntry = (type: EntryType, cust?: KhataAccount) => {
    setError(null);
    setDraft({
      type,
      name: cust?.displayName ?? '',
      phone: cust?.phone ?? '',
      // Receiving from a customer pre-fills what they owe (as before).
      amount: type === 'PAYMENT' && cust && cust.balance > 0 ? cust.balance.toString() : '',
      // "Jama" (not "Cash Jama"): the mode is added on save, e.g. "Jama (UPI)".
      note: type === 'PAYMENT' ? (cust ? 'Balance Payment Received' : 'Jama') : '',
      date: getTodayStr(),
      mode: 'CASH',
    });
  };

  const draftAccount = draft ? byKey.get(draft.name.trim().toLowerCase()) : undefined;

  const save = async () => {
    if (!draft || busy) return;
    const today = getTodayStr();
    const problem = entryError({ name: draft.name, amountText: draft.amount, dateStr: draft.date, today });
    if (problem) {
      setError(problem);
      return;
    }
    setBusy(true);
    try {
      if (!(await authController.requirePermission('khata.customer', 'customer khata'))) return;
      if (!(await allowChangeOn(draft.date, 'a khata entry'))) return;
      const desc = draft.note.trim() || (draft.type === 'PAYMENT' ? 'Payment Received' : 'Food Udhaar');
      // Phase 4a: udhaar = sale bill (once converted); payment = balance only.
      try {
        recordManualKhataEntry({
          // An existing customer keeps their spelling (typing "rahul" adds to "Rahul").
          customerName: draftAccount?.displayName ?? draft.name.trim(),
          type: draft.type,
          amount: parseFloat(draft.amount),
          description: desc,
          phone: draft.phone,
          dateStr: draft.date,
          paymentMode: draft.mode,
          staffName: authController.getState().actor?.name || 'Admin',
        });
      } catch (err) {
        console.error('Khata entry err:', err);
        setError('Could not save this entry. Please try again.');
        return;
      }
      reload();
      setOpenKey(draft.name.trim().toLowerCase());
      setDraft(null);
    } finally {
      setBusy(false);
    }
  };

  const removeEntry = async (tx: CustomerKhataTx) => {
    if (!(await authController.requirePermission('khata.delete', 'deleting a khata entry'))) return;
    if (!(await allowChangeOn(tx.dateStr, 'deleting a khata entry'))) return;
    const extra = tx.billNumber ? ` This also removes its sale bill ${tx.billNumber}.` : '';
    if (!window.confirm(`Delete ${tx.type === 'UDHAAR' ? 'udhaar' : 'payment'} ${rupees(tx.amount)} for ${tx.customerName}?${extra}`)) return;
    deleteCustomerKhataTx(tx.id);
    reload();
  };

  const clearAccount = async (cust: KhataAccount) => {
    if (!(await authController.requirePermission('khata.delete', 'clearing a khata account'))) return;
    const closedDay = cust.txs.map((t) => t.dateStr).find((d) => isDayClosed(d));
    if (closedDay && !(await allowChangeOn(closedDay, 'clearing khata entries'))) return;
    if (window.confirm(`Clear all Khata history for ${cust.displayName}?`)) {
      clearCustomerAccount(cust.displayName);
      setOpenKey(null);
      reload();
    }
  };

  const filters: { id: KhataFilter; label: string; count: number }[] = [
    { id: 'ALL', label: 'All', count: accounts.length },
    { id: 'DUE', label: 'Owe money', count: totals.customersDue },
    { id: 'SETTLED', label: 'Settled', count: totals.settled },
  ];

  return (
    <div className="space-y-4">
      {/* Total due */}
      <Card padding="lg" className="space-y-4">
        <div>
          <p className="text-[13px] font-medium text-muted">Customers owe you</p>
          <p className="mt-1 text-[32px] font-bold leading-10 tracking-tight tabular-nums text-ink">{rupees(totals.due)}</p>
          <p className="mt-1 text-[13px] text-muted tabular-nums">
            {totals.customersDue === 0
              ? 'Nobody owes anything'
              : `${totals.customersDue} ${totals.customersDue === 1 ? 'customer' : 'customers'} with udhaar`}
          </p>
        </div>
        {/* Phone fix: side by side from 380px wide, stacked below, so no label is cut. */}
        <div className="grid grid-cols-1 gap-2 min-[380px]:grid-cols-2 [&>button]:px-3">
          <Button variant="secondary" size="lg" leftIcon={<Plus className="h-5 w-5" />} onClick={() => openEntry('UDHAAR')}>
            Add udhaar
          </Button>
          <Button size="lg" leftIcon={<HandCoins className="h-5 w-5" />} onClick={() => openEntry('PAYMENT')}>
            Take payment
          </Button>
        </div>
      </Card>

      {/* Search + filter */}
      <div className="space-y-3">
        <Input
          type="text"
          inputMode="search"
          aria-label="Search customers"
          placeholder="Search name or phone"
          prefix={<Search />}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          wrapperClassName="space-y-0"
        />
        <div className="no-scrollbar -mx-1 flex gap-2 overflow-x-auto px-1" role="group" aria-label="Show">
          {filters.map((f) => (
            <Chip key={f.id} selected={filter === f.id} onClick={() => setFilter(f.id)}>
              {f.label}
              <span className="tabular-nums opacity-70">{f.count}</span>
            </Chip>
          ))}
        </div>
      </div>

      {/* Accounts */}
      {shown.length === 0 ? (
        <Card padding="none">
          <EmptyState
            icon={<BookUser />}
            title={accounts.length === 0 ? 'No khata yet' : 'No customers match'}
            description={
              accounts.length === 0
                ? 'Choose "Customer khata" at Billing checkout, or tap Add udhaar above.'
                : 'Try another name or phone number, or change the filter.'
            }
          />
        </Card>
      ) : (
        <Card padding="none">
          <ul className="divide-y divide-line">
            {shown.map((cust) => {
              const open = openKey === cust.key;
              return (
                <li key={cust.key}>
                  <button
                    type="button"
                    aria-expanded={open}
                    onClick={() => setOpenKey(open ? null : cust.key)}
                    className={cn('flex min-h-[64px] w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-surface-2 sm:px-5', FOCUS_RING, open && 'bg-surface-2')}
                  >
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-brand-soft text-sm font-bold text-brand-text">
                      {cust.displayName.charAt(0).toUpperCase()}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold text-ink">{cust.displayName}</span>
                      <span className="block truncate text-[12px] text-muted tabular-nums">
                        {cust.phone ? `${cust.phone} · ` : ''}
                        {cust.txs.length} {cust.txs.length === 1 ? 'entry' : 'entries'} · last {niceDate(cust.lastDate)}
                      </span>
                    </span>
                    <BalanceText balance={cust.balance} className="text-[15px]" />
                    <ChevronDown className={cn('h-4 w-4 shrink-0 text-faint transition-transform', open && 'rotate-180')} aria-hidden="true" />
                  </button>

                  {open && (
                    <div className="space-y-4 border-t border-line bg-surface px-4 pb-4 pt-3 sm:px-5">
                      <dl className="grid grid-cols-3 gap-2">
                        {([
                          ['Udhaar', rupees(cust.totalUdhaar), 'text-ink'],
                          ['Paid', rupees(cust.totalPaid), 'text-success'],
                          ['Balance', rupees(cust.balance), cust.balance > 0 ? 'text-danger' : 'text-success'],
                        ] as const).map(([label, value, tone]) => (
                          <div key={label} className="rounded-control bg-surface-2 px-3 py-2">
                            <dt className="text-[12px] text-muted">{label}</dt>
                            <dd className={cn('text-sm font-semibold tabular-nums', tone)}>{value}</dd>
                          </div>
                        ))}
                      </dl>

                      <div className="flex flex-wrap gap-2">
                        <Button leftIcon={<HandCoins className="h-4 w-4" />} onClick={() => openEntry('PAYMENT', cust)}>
                          Receive payment
                        </Button>
                        <Button variant="secondary" leftIcon={<Plus className="h-4 w-4" />} onClick={() => openEntry('UDHAAR', cust)}>
                          Add udhaar
                        </Button>
                        <Button
                          variant="secondary"
                          leftIcon={<MessageCircle className="h-4 w-4 text-success" />}
                          onClick={() => window.open(whatsAppUrl(cust.phone, whatsAppMessage(cust)), '_blank')}
                        >
                          WhatsApp
                        </Button>
                        {cust.phone && (
                          <a
                            href={`tel:${cust.phone.replace(/[^\d+]/g, '')}`}
                            aria-label={`Call ${cust.displayName}`}
                            className={cn('inline-flex h-11 w-11 items-center justify-center rounded-control border border-line bg-surface text-ink hover:bg-surface-2', FOCUS_RING)}
                          >
                            <Phone className="h-4 w-4" />
                          </a>
                        )}
                      </div>

                      <div>
                        <h4 className="mb-1 text-[12px] font-semibold uppercase tracking-wide text-muted">History</h4>
                        <ul className="divide-y divide-line rounded-control border border-line">
                          {cust.txs.map((tx) => {
                            const udhaar = tx.type === 'UDHAAR';
                            return (
                              <li key={tx.id} className="flex items-center gap-3 py-1.5 pl-3 pr-1">
                                <div className="min-w-0 flex-1 py-1">
                                  <p className="flex flex-wrap items-center gap-1.5">
                                    <Badge tone={udhaar ? 'danger' : 'success'} size="sm">
                                      {udhaar ? 'Udhaar' : tx.refundNumber ? 'Refund credit' : 'Jama'}
                                    </Badge>
                                    <span className="truncate text-[13px] font-medium text-ink">{tx.description}</span>
                                  </p>
                                  <p className="mt-0.5 text-[12px] text-muted tabular-nums">
                                    {niceDate(tx.dateStr)}
                                    {tx.billNumber ? ` · ${tx.billNumber}` : ''}
                                    {tx.refundNumber ? ` · ${tx.refundNumber}` : ''}
                                  </p>
                                </div>
                                <span className={cn('text-[13px] font-semibold tabular-nums', udhaar ? 'text-danger' : 'text-success')}>
                                  {udhaar ? '+' : '−'}
                                  {rupees(tx.amount)}
                                </span>
                                {/* Shown to everyone: a cashier's tap asks for an Admin PIN (Phase 3). */}
                                <Button variant="ghost" size="icon" aria-label={`Delete entry ${rupees(tx.amount)} on ${tx.dateStr}`} onClick={() => removeEntry(tx)}>
                                  <Trash2 className="h-4 w-4 text-danger" />
                                </Button>
                              </li>
                            );
                          })}
                        </ul>
                      </div>

                      <Button variant="ghost" className="-ml-3 text-danger" leftIcon={<UserX className="h-4 w-4" />} onClick={() => clearAccount(cust)}>
                        Delete this customer's khata
                      </Button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </Card>
      )}

      {/* Add udhaar / receive payment */}
      {draft && (
        <Modal
          open
          size="sm"
          onClose={() => setDraft(null)}
          dismissible={!busy}
          title={draft.type === 'PAYMENT' ? 'Receive payment' : 'Add udhaar'}
          description={draft.type === 'PAYMENT' ? 'Money received from a customer for their khata.' : 'Food given now, paid later.'}
          footer={
            <>
              <Button variant="secondary" onClick={() => setDraft(null)} disabled={busy}>
                Cancel
              </Button>
              <Button size="lg" loading={busy} onClick={save}>
                {draft.type === 'PAYMENT' ? 'Save payment' : 'Save udhaar'}
                {parseFloat(draft.amount) > 0 ? ` ${rupees(parseFloat(draft.amount))}` : ''}
              </Button>
            </>
          }
        >
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              save();
            }}
          >
            <div className="grid grid-cols-2 gap-2" role="group" aria-label="Entry type">
              <Chip block selected={draft.type === 'UDHAAR'} onClick={() => setDraft({ ...draft, type: 'UDHAAR' })}>
                Udhaar (owes)
              </Chip>
              <Chip block selected={draft.type === 'PAYMENT'} onClick={() => setDraft({ ...draft, type: 'PAYMENT' })}>
                Jama (paid)
              </Chip>
            </div>
            <Input
              label="Customer name"
              list="khata-customer-names"
              autoComplete="off"
              value={draft.name}
              onChange={(e) => {
                setDraft({ ...draft, name: e.target.value });
                setError(null);
              }}
              placeholder="e.g. Sameer"
              hint={
                draftAccount
                  ? `Current balance ${draftAccount.balance > 0 ? rupees(draftAccount.balance) + ' due' : draftAccount.balance < 0 ? rupees(-draftAccount.balance) + ' advance' : 'settled'}`
                  : draft.name.trim()
                  ? 'New customer'
                  : undefined
              }
            />
            <datalist id="khata-customer-names">
              {accounts.map((a) => (
                <option key={a.key} value={a.displayName} />
              ))}
            </datalist>
            <Input
              label="Amount"
              numeric
              type="number"
              step="any"
              min="0"
              prefix="₹"
              value={draft.amount}
              onChange={(e) => {
                setDraft({ ...draft, amount: e.target.value });
                setError(null);
              }}
              placeholder="e.g. 250"
              className="text-lg font-bold"
            />
            {draft.type === 'PAYMENT' && (
              <div>
                <p className="mb-1.5 text-[13px] font-medium text-ink">Received by</p>
                <div className="grid grid-cols-2 gap-2" role="group" aria-label="Received by">
                  <Chip block selected={draft.mode === 'CASH'} onClick={() => setDraft({ ...draft, mode: 'CASH' })}>
                    Cash
                  </Chip>
                  <Chip block selected={draft.mode === 'UPI'} onClick={() => setDraft({ ...draft, mode: 'UPI' })}>
                    UPI
                  </Chip>
                </div>
                <p className="mt-1.5 text-[12px] text-muted">Counts in that day's cash or UPI.</p>
              </div>
            )}
            <div className="grid gap-4 sm:grid-cols-2">
              <Input
                label="Date"
                type="date"
                value={draft.date}
                max={getTodayStr()}
                onChange={(e) => e.target.value && setDraft({ ...draft, date: e.target.value })}
              />
              <Input label="Phone (optional)" type="tel" inputMode="tel" value={draft.phone} onChange={(e) => setDraft({ ...draft, phone: e.target.value })} placeholder="98XXXXXXXX" />
            </div>
            <Input
              label="Note / items"
              value={draft.note}
              onChange={(e) => setDraft({ ...draft, note: e.target.value })}
              placeholder="e.g. 2 Zinger Burger / Cash Jama"
            />
            {error && (
              <p role="alert" className="rounded-control border border-danger/25 bg-danger-soft px-3 py-2 text-[13px] font-medium text-danger">
                {error}
              </p>
            )}
            <button type="submit" className="hidden" aria-hidden="true" tabIndex={-1} />
          </form>
        </Modal>
      )}
    </div>
  );
}
