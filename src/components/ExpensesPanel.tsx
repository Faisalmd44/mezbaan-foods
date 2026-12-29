// Phase 4c: expense book (Sales → Expenses). Existing card / modal styles.
import React, { useMemo, useState } from 'react';
import { Plus, Trash2, Pencil, X } from 'lucide-react';
import { formatPrice } from '../utils/format';
import { authController } from '../auth/authController';
import { allowChangeOn } from '../closing/guards';
import { toDateKey } from '../finance/profit';
import {
  addExpense, deleteExpense, loadExpenses, updateExpense, CATEGORY_LABEL, EXPENSE_CATEGORIES,
  type Expense, type ExpenseCategory, type ExpenseInput
} from '../expenses/expenses';

const today = () => toDateKey(Date.now());
const thisMonth = () => today().slice(0, 7);
const monthOf = (e: Expense) => e.month ?? e.dateKey.slice(0, 7);

function ExpenseForm({ initial, canMonthly, onClose }: { initial: Expense | null; canMonthly: boolean; onClose: (saved: boolean) => void }) {
  const [kind, setKind] = useState<'dated' | 'monthly'>(initial?.kind ?? 'dated');
  const [dateKey, setDateKey] = useState(initial?.kind === 'dated' ? initial.dateKey : today());
  const [month, setMonth] = useState(initial?.month ?? thisMonth());
  const [amount, setAmount] = useState(initial ? String(initial.amount) : '');
  const [category, setCategory] = useState<ExpenseCategory>(initial?.category ?? 'GAS');
  const [note, setNote] = useState(initial?.note ?? '');
  const [method, setMethod] = useState<'CASH' | 'UPI'>(initial?.method ?? 'CASH');
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const input: ExpenseInput = { kind, dateKey, month, amount: parseFloat(amount), category, note, method };
    const perm = initial ? 'expenses.manage' : 'expenses.add';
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
  };

  const field = 'w-full px-3 py-2 bg-[#F8F9FA] border border-[#E2E4E8] rounded-xl text-xs font-bold text-[#1E1E24]';
  const toggle = (active: boolean) => `py-2 rounded-xl text-xs font-bold border ${active ? 'bg-[#1E1E24] text-white border-[#1E1E24]' : 'bg-[#F8F9FA] text-[#6B6B75] border-[#E2E4E8]'}`;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
      <div className="bg-white rounded-2xl max-w-sm w-full shadow-2xl overflow-hidden">
        <div className="p-4 border-b border-[#E2E4E8] flex items-center justify-between">
          <h3 className="font-bold text-[#1E1E24] text-base">{initial ? 'Edit expense' : 'Add expense'}</h3>
          <button type="button" onClick={() => onClose(false)} className="text-neutral-400 hover:text-neutral-700">
            <X className="w-5 h-5" />
          </button>
        </div>
        <form onSubmit={submit} className="p-4 space-y-3 text-xs">
          {canMonthly && (
            <div className="grid grid-cols-2 gap-2">
              <button type="button" onClick={() => setKind('dated')} className={toggle(kind === 'dated')}>Day expense</button>
              <button type="button" onClick={() => setKind('monthly')} className={toggle(kind === 'monthly')}>Monthly fixed</button>
            </div>
          )}
          {kind === 'dated' ? (
            <label className="block">
              <span className="block font-semibold text-[#1E1E24] mb-1">Date</span>
              <input type="date" value={dateKey} max={today()} onChange={(e) => setDateKey(e.target.value)} className={field} />
            </label>
          ) : (
            <label className="block">
              <span className="block font-semibold text-[#1E1E24] mb-1">Month</span>
              <input type="month" value={month} onChange={(e) => setMonth(e.target.value)} className={field} />
            </label>
          )}
          <label className="block">
            <span className="block font-semibold text-[#1E1E24] mb-1">Amount (₹)</span>
            <input type="number" step="any" min="0" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="e.g. 950" className={field} />
          </label>
          <label className="block">
            <span className="block font-semibold text-[#1E1E24] mb-1">Category</span>
            <select value={category} onChange={(e) => setCategory(e.target.value as ExpenseCategory)} className={field}>
              {EXPENSE_CATEGORIES.map((c) => (
                <option key={c} value={c}>{CATEGORY_LABEL[c]}</option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="block font-semibold text-[#1E1E24] mb-1">Note {category === 'OTHER' ? '(required)' : '(optional)'}</span>
            <input type="text" value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Commercial cylinder" className="w-full px-3 py-2 bg-[#F8F9FA] border border-[#E2E4E8] rounded-xl text-xs text-[#1E1E24]" />
          </label>
          {kind === 'dated' && (
            <div className="grid grid-cols-2 gap-2">
              <button type="button" onClick={() => setMethod('CASH')} className={toggle(method === 'CASH')}>Cash</button>
              <button type="button" onClick={() => setMethod('UPI')} className={toggle(method === 'UPI')}>UPI</button>
            </div>
          )}
          <p className="text-[10px] text-[#6B6B75]">Raw materials and packaging go in Purchase (they are counted through recipe cost).</p>
          {error && <p className="text-xs text-red-600 bg-red-50 p-2 rounded-lg border border-red-200">{error}</p>}
          <div className="pt-1 flex gap-2">
            <button type="button" onClick={() => onClose(false)} className="flex-1 py-2.5 rounded-xl border border-[#E2E4E8] font-semibold text-[#6B6B75]">Cancel</button>
            <button type="submit" className="flex-1 py-2.5 rounded-xl bg-[#1E1E24] text-white font-bold">Save</button>
          </div>
        </form>
      </div>
    </div>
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
      <div className="bg-white rounded-2xl border border-[#E2E4E8] p-4 shadow-xs space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <span className="text-[11px] font-bold uppercase tracking-wider text-[#6B6B75]">{isAdmin ? 'Expenses this month' : 'Expenses (last 7 days)'}</span>
            <div className="text-xl font-extrabold text-[#1E1E24]">₹{formatPrice(total)}</div>
          </div>
          {isAdmin && (
            <input type="month" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} className="px-2 py-1 bg-[#F8F9FA] border border-[#E2E4E8] rounded-lg text-[11px] font-bold text-[#1E1E24]" />
          )}
        </div>
        <div className="grid grid-cols-3 gap-2 text-[11px]">
          <div className="bg-[#F8F9FA] rounded-xl p-2"><span className="text-[#6B6B75] block">Cash</span><span className="font-bold text-[#1E1E24]">₹{formatPrice(cash)}</span></div>
          <div className="bg-[#F8F9FA] rounded-xl p-2"><span className="text-[#6B6B75] block">UPI</span><span className="font-bold text-[#1E1E24]">₹{formatPrice(upi)}</span></div>
          <div className="bg-[#F8F9FA] rounded-xl p-2"><span className="text-[#6B6B75] block">Monthly fixed</span><span className="font-bold text-[#1E1E24]">₹{formatPrice(fixed)}</span></div>
        </div>
        {byCategory.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {byCategory.map(({ c, sum }) => (
              <span key={c} className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-[#FF6B35]/10 text-[#1E1E24]">{CATEGORY_LABEL[c]} ₹{formatPrice(sum)}</span>
            ))}
          </div>
        )}
        <button type="button" onClick={() => setEditing('new')} className="w-full bg-[#1E1E24] text-white font-semibold py-2.5 px-4 rounded-xl text-xs flex items-center justify-center gap-1.5">
          <Plus className="w-3.5 h-3.5" /> Add expense
        </button>
      </div>

      <div className="bg-white rounded-2xl border border-[#E2E4E8] shadow-xs divide-y divide-[#E2E4E8]/70">
        {visible.length === 0 ? (
          <div className="p-4 text-xs text-[#6B6B75] text-center">No expenses yet.</div>
        ) : (
          visible.map((e) => (
            <div key={e.id} className="p-3 flex items-center justify-between gap-2 text-xs">
              <div className="min-w-0">
                <div className="font-bold text-[#1E1E24]">
                  {CATEGORY_LABEL[e.category]}
                  {e.kind === 'monthly' && <span className="ml-1.5 text-[10px] font-bold px-1.5 py-0.5 rounded bg-neutral-100 text-[#6B6B75]">MONTHLY</span>}
                </div>
                <div className="text-[10px] text-[#6B6B75] truncate">
                  {e.kind === 'monthly' ? e.month : e.dateKey}
                  {e.method ? ` · ${e.method}` : ''}
                  {e.note ? ` · ${e.note}` : ''} · {e.byName}
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <span className="font-extrabold text-[#1E1E24]">₹{formatPrice(e.amount)}</span>
                {isAdmin && (
                  <>
                    <button type="button" onClick={() => setEditing(e)} className="text-[#6B6B75] hover:text-[#1E1E24] p-1"><Pencil className="w-3.5 h-3.5" /></button>
                    <button type="button" onClick={() => remove(e)} className="text-red-500 hover:text-red-700 p-1"><Trash2 className="w-3.5 h-3.5" /></button>
                  </>
                )}
              </div>
            </div>
          ))
        )}
      </div>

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
