// Phase 4c: expense book (Sales → Expenses). Phase 6c: rebuilt with the kit; same rules.
import React, { useMemo, useState } from 'react';
import { Plus, Trash2, Pencil, Wallet } from 'lucide-react';
import { formatPrice } from '../utils/format';
import { authController } from '../auth/authController';
import { allowChangeOn } from '../closing/guards';
import { toDateKey } from '../finance/profit';
import {
  addExpense, deleteExpense, loadExpenses, updateExpense, CATEGORY_LABEL, EXPENSE_CATEGORIES,
  type Expense, type ExpenseCategory, type ExpenseInput
} from '../expenses/expenses';
import { Badge, Button, Card, Chip, EmptyState, Input, Modal } from '../ui';

const today = () => toDateKey(Date.now());
const thisMonth = () => today().slice(0, 7);
const monthOf = (e: Expense) => e.month ?? e.dateKey.slice(0, 7);
const rupees = (n: number) => `₹${formatPrice(n)}`;

function ExpenseForm({ initial, canMonthly, onClose }: { initial: Expense | null; canMonthly: boolean; onClose: (saved: boolean) => void }) {
  const [kind, setKind] = useState<'dated' | 'monthly'>(initial?.kind ?? 'dated');
  const [dateKey, setDateKey] = useState(initial?.kind === 'dated' ? initial.dateKey : today());
  const [month, setMonth] = useState(initial?.month ?? thisMonth());
  const [amount, setAmount] = useState(initial ? String(initial.amount) : '');
  const [category, setCategory] = useState<ExpenseCategory>(initial?.category ?? 'GAS');
  const [note, setNote] = useState(initial?.note ?? '');
  const [method, setMethod] = useState<'CASH' | 'UPI'>(initial?.method ?? 'CASH');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (busy) return;
    const input: ExpenseInput = { kind, dateKey, month, amount: parseFloat(amount), category, note, method };
    const perm = initial ? 'expenses.manage' : 'expenses.add';
    setBusy(true);
    try {
      if (!(await authController.requirePermission(perm, initial ? 'changing an expense' : 'adding an expense'))) return;
      // Phase 4e: closed days (both the old and the new date when editing).
      if (kind === 'dated' && !(await allowChangeOn(dateKey, 'an expense'))) return;
      if (initial?.kind === 'dated' && initial.dateKey !== dateKey && !(await allowChangeOn(initial.dateKey, 'an expense'))) return;
      const r = initial ? updateExpense(initial.id, input) : addExpense(input);
      if (!r.ok) {
        setError(r.error);
        return;
      }
      onClose(true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      size="sm"
      onClose={() => onClose(false)}
      dismissible={!busy}
      title={initial ? 'Edit expense' : 'Add expense'}
      description="Raw materials and packaging go in Purchase (they are counted through recipe cost)."
      footer={
        <>
          <Button variant="secondary" onClick={() => onClose(false)} disabled={busy}>
            Cancel
          </Button>
          <Button size="lg" loading={busy} onClick={() => submit()}>
            Save
          </Button>
        </>
      }
    >
      <form onSubmit={submit} className="space-y-4">
        {canMonthly && (
          <div className="grid grid-cols-2 gap-2" role="group" aria-label="Type">
            <Chip block selected={kind === 'dated'} onClick={() => setKind('dated')}>
              Day expense
            </Chip>
            <Chip block selected={kind === 'monthly'} onClick={() => setKind('monthly')}>
              Monthly fixed
            </Chip>
          </div>
        )}
        <Input
          label="Amount"
          numeric
          type="number"
          step="any"
          min="0"
          prefix="₹"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          placeholder="e.g. 950"
          className="text-lg font-bold"
        />
        <div>
          <p className="mb-1.5 text-[13px] font-medium text-ink">Category</p>
          <div className="flex flex-wrap gap-2" role="group" aria-label="Category">
            {EXPENSE_CATEGORIES.map((c) => (
              <Chip key={c} selected={category === c} onClick={() => setCategory(c)}>
                {CATEGORY_LABEL[c]}
              </Chip>
            ))}
          </div>
        </div>
        {kind === 'dated' ? (
          <Input label="Date" type="date" value={dateKey} max={today()} onChange={(e) => setDateKey(e.target.value)} />
        ) : (
          <Input label="Month" type="month" value={month} onChange={(e) => setMonth(e.target.value)} />
        )}
        <Input
          label={`Note ${category === 'OTHER' ? '(required)' : '(optional)'}`}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="e.g. Commercial cylinder"
        />
        {kind === 'dated' && (
          <div>
            <p className="mb-1.5 text-[13px] font-medium text-ink">Paid by</p>
            <div className="grid grid-cols-2 gap-2" role="group" aria-label="Paid by">
              <Chip block selected={method === 'CASH'} onClick={() => setMethod('CASH')}>
                Cash
              </Chip>
              <Chip block selected={method === 'UPI'} onClick={() => setMethod('UPI')}>
                UPI
              </Chip>
            </div>
          </div>
        )}
        {error && (
          <p role="alert" className="rounded-control border border-danger/25 bg-danger-soft px-3 py-2 text-[13px] font-medium text-danger">
            {error}
          </p>
        )}
        <button type="submit" className="hidden" aria-hidden="true" tabIndex={-1} />
      </form>
    </Modal>
  );
}

export const ExpensesPanel: React.FC<{ onChanged: () => void }> = ({ onChanged }) => {
  const isAdmin = authController.can('expenses.manage');
  const [month, setMonth] = useState(thisMonth());
  const [list, setList] = useState<Expense[]>(() => loadExpenses());
  const [editing, setEditing] = useState<Expense | 'new' | null>(null);

  const refresh = () => {
    setList(loadExpenses());
    onChanged();
  };

  // Admin sees the whole book by month; others see the last 7 days of day expenses.
  const weekAgo = toDateKey(Date.now() - 6 * 86_400_000);
  const visible = useMemo(
    () => (isAdmin ? list.filter((e) => monthOf(e) === month) : list.filter((e) => e.kind === 'dated' && e.dateKey >= weekAgo)),
    [list, month, isAdmin, weekAgo]
  );
  const total = visible.reduce((s, e) => s + e.amount, 0);
  const cash = visible.filter((e) => e.method === 'CASH').reduce((s, e) => s + e.amount, 0);
  const upi = visible.filter((e) => e.method === 'UPI').reduce((s, e) => s + e.amount, 0);
  const fixed = visible.filter((e) => e.kind === 'monthly').reduce((s, e) => s + e.amount, 0);
  const byCategory = EXPENSE_CATEGORIES.map((c) => ({ c, sum: visible.filter((e) => e.category === c).reduce((s, e) => s + e.amount, 0) })).filter((x) => x.sum > 0);

  const remove = async (e: Expense) => {
    if (!(await authController.requirePermission('expenses.manage', 'deleting an expense'))) return;
    if (e.kind === 'dated' && !(await allowChangeOn(e.dateKey, 'deleting an expense'))) return;
    if (!window.confirm(`Delete ${CATEGORY_LABEL[e.category]} ₹${formatPrice(e.amount)}?`)) return;
    deleteExpense(e.id);
    refresh();
  };

  return (
    <div className="space-y-4">
      <Card padding="lg" className="space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-[13px] font-medium text-muted">{isAdmin ? 'Expenses in month' : 'Expenses (last 7 days)'}</p>
            <p className="mt-1 text-[28px] font-bold leading-9 tracking-tight tabular-nums text-ink">{rupees(total)}</p>
          </div>
          {isAdmin && (
            <Input
              type="month"
              aria-label="Month"
              value={month}
              onChange={(e) => e.target.value && setMonth(e.target.value)}
              wrapperClassName="w-[170px] space-y-0"
              className="tabular-nums"
            />
          )}
        </div>
        <dl className="grid grid-cols-3 gap-2">
          {([
            ['Cash', cash],
            ['UPI', upi],
            ['Monthly fixed', fixed],
          ] as const).map(([label, value]) => (
            <div key={label} className="rounded-control bg-surface-2 px-3 py-2">
              <dt className="text-[12px] text-muted">{label}</dt>
              <dd className="text-sm font-semibold tabular-nums text-ink">{rupees(value)}</dd>
            </div>
          ))}
        </dl>
        {byCategory.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {byCategory.map(({ c, sum }) => (
              <Badge key={c} tone="brand">
                {CATEGORY_LABEL[c]} {rupees(sum)}
              </Badge>
            ))}
          </div>
        )}
        <Button size="lg" fullWidth leftIcon={<Plus className="h-5 w-5" />} onClick={() => setEditing('new')}>
          Add expense
        </Button>
      </Card>

      <Card padding="none">
        {visible.length === 0 ? (
          <EmptyState
            icon={<Wallet />}
            title="No expenses yet"
            description="Add rent, gas, electricity and other spending so profit stays correct."
          />
        ) : (
          <ul className="divide-y divide-line">
            {visible.map((e) => (
              <li key={e.id} className="flex items-center gap-3 py-2 pl-4 pr-2">
                <div className="min-w-0 flex-1 py-1">
                  <p className="flex items-center gap-2 text-sm font-semibold text-ink">
                    {CATEGORY_LABEL[e.category]}
                    {e.kind === 'monthly' && (
                      <Badge size="sm" tone="neutral">
                        Monthly
                      </Badge>
                    )}
                  </p>
                  <p className="truncate text-[12px] text-muted tabular-nums">
                    {e.kind === 'monthly' ? e.month : e.dateKey}
                    {e.method ? ` · ${e.method === 'CASH' ? 'Cash' : 'UPI'}` : ''}
                    {e.note ? ` · ${e.note}` : ''} · {e.byName}
                  </p>
                </div>
                <span className="text-sm font-semibold tabular-nums text-ink">{rupees(e.amount)}</span>
                {isAdmin && (
                  <div className="flex shrink-0">
                    <Button variant="ghost" size="icon" aria-label={`Edit ${CATEGORY_LABEL[e.category]} ${rupees(e.amount)}`} onClick={() => setEditing(e)}>
                      <Pencil className="h-4 w-4 text-muted" />
                    </Button>
                    <Button variant="ghost" size="icon" aria-label={`Delete ${CATEGORY_LABEL[e.category]} ${rupees(e.amount)}`} onClick={() => remove(e)}>
                      <Trash2 className="h-4 w-4 text-danger" />
                    </Button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>

      {editing && (
        <ExpenseForm
          initial={editing === 'new' ? null : editing}
          canMonthly={isAdmin}
          onClose={(saved) => {
            setEditing(null);
            if (saved) refresh();
          }}
        />
      )}
    </div>
  );
};
